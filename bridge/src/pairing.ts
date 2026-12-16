/**
 * Pairing web UI ↔ plugin (ADR-0004): one-time link (60 s) → long-lived device token, bound to the
 * certificate hash. Only the SHA-256 of the token is stored.
 * Further browsers: 6-digit code in the Mumble log, entered on the page (ADR-0012).
 * Key cabinet (ADR-0015): every token ("key") also has a coarse device label and when it was last used.
 * New keys are announced in the Mumble log of their owner, once per plugin address (ADR-0017).
 *
 * The keys are kept by the foundation (PairingService, site office ADR-0038) and come with every snapshot, so a
 * cookie is checked locally; links and codes live for a minute or five and stay in this service's memory.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { Code, ConnectError, createClient, type Client, type Transport } from "@connectrpc/connect";
import type { DeviceKey, Locale } from "@ruumble/protocol";
import { RateLimiter } from "./access.ts";
import { PairingService } from "./gen/ruumble/foundation/v1/pairing_pb.js";

/** a key as the service reads it: the foundation's DeviceKey */
export interface KeyEntry {
  tokenSha256: string;
  certHash: string;
  name: string;
  createdUnixMs: bigint;
  device: string;
  /** 0: not known */
  lastUsedUnixMs: bigint;
}

/** who revokes a key by its id: the owner, or someone connected with Write on the root channel */
export interface KeyActor {
  certHash: string;
  /** 0 when not connected */
  session: number;
}

/** where the keys are kept: the foundation, or memory in the tests */
export interface KeyStore {
  /** every key, from the latest snapshot; null before the first */
  all(): readonly KeyEntry[] | null;
  /** resolves once the key is in `all()` */
  issue(key: { tokenSha256: string; certHash: string; name: string; device: string }): Promise<void>;
  /** a web UI connected with this key (last used at most hourly, the device label if the key has none) */
  touch(tokenSha256: string, device: string): Promise<void>;
  /** keys of the person not told to plugin connections from this address yet; they count as told afterwards */
  notice(certHash: string, address: string): Promise<{ device: string; created: number }[]>;
  /** by the token's hash (logout) or by the key's id with the actor; resolves once the key is gone from `all()` */
  revoke(key: { tokenSha256: string } | { id: string; actor: KeyActor }): Promise<KeyEntry | "not-found" | "forbidden">;
}

/** coarse, privacy-friendly description of a browser: browser family and operating system, no versions */
export function deviceLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? "";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "";
  return browser && os ? `${browser} on ${os}` : browser || os;
}

/** the public name of a key: the start of its stored hash (the token itself cannot be derived from it) */
const keyId = (hash: string) => hash.slice(0, 16);

/** a request for codes (ADR-0012): one code per matching plugin */
interface CodeRequest {
  codes: Map<string, { certHash: string; name: string }>;
  expires: number;
  attempts: number;
}

export const CODE_REQUEST_TTL_MS = 5 * 60_000;
export const CODE_ATTEMPTS = 5;
export const CODE_REQUEST_INTERVAL_MS = 10_000;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** notice in the Mumble log; Mumble prefixes "Ruumble:" */
const CODE_TEXT: Record<Locale, (code: string) => string> = {
  de: (code) => `Kopplungscode für einen Browser: ${code} (5 Minuten gültig). Ignoriere ihn, wenn du ihn nicht angefordert hast.`,
  en: (code) => `Pairing code for a browser: ${code} (valid for 5 minutes). Ignore it if you did not request it.`,
};

/** notice in the Mumble log about a new key; `device` as stored ("Firefox on Linux") */
const KEY_TEXT: Record<Locale, (device: string, date: string | null) => string> = {
  de: (device, date) =>
    `${date ? `Am ${date} wurde` : "Gerade wurde"} ein Browser mit deinem Mumble-Zertifikat gekoppelt (${device.replace(" on ", " unter ") || "unbekannter Browser"}). Warst du das nicht, ziehe den Schlüssel in Ruumble unter „Meine Schlüssel“ zurück.`,
  en: (device, date) =>
    `${date ? `On ${date}, a` : "A"} browser was paired with your Mumble certificate (${device || "unknown browser"}). If that was not you, revoke the key in Ruumble under "My keys".`,
};

/** a key paired less than this long ago is "just now" in the notice */
const JUST_NOW_MS = 10 * 60_000;

export function newKeyText(device: string, created: number, now: number, locale: Locale = "de"): string {
  const date = now - created < JUST_NOW_MS ? null : new Date(created).toLocaleDateString(locale === "de" ? "de-DE" : "en-GB", { day: "numeric", month: "long", year: "numeric" });
  return KEY_TEXT[locale](device, date);
}

/** the code without spaces: a double click in the Mumble log selects all of it; the page accepts it with or without them */
export function pairingCodeText(code: string, locale: Locale = "de"): string {
  return CODE_TEXT[locale](code);
}

export class Pairing {
  private readonly keyStore: KeyStore;
  private readonly codeTtlMs: number;
  private readonly codes = new Map<string, { certHash: string; name: string; expires: number }>();
  private readonly requests = new Map<string, CodeRequest>();
  /** one request with codes per address and 10 s */
  private readonly codeRequests = new RateLimiter(1, CODE_REQUEST_INTERVAL_MS);

  constructor(keys: KeyStore, codeTtlMs = 60_000) {
    this.keyStore = keys;
    this.codeTtlMs = codeTtlMs;
  }

  /** the keys are known (a snapshot arrived): before that, nobody can be told they are not paired */
  get ready(): boolean {
    return this.keyStore.all() !== null;
  }

  private entry(token: string | undefined): KeyEntry | undefined {
    if (!token) return undefined;
    const hash = sha256(token);
    return this.keyStore.all()?.find((k) => k.tokenSha256 === hash);
  }

  createCode(certHash: string, name: string, now = Date.now()): string {
    for (const [c, v] of this.codes) if (v.expires < now) this.codes.delete(c);
    const code = randomBytes(16).toString("base64url");
    this.codes.set(code, { certHash, name, expires: now + this.codeTtlMs });
    return code;
  }

  /** exchange a one-time code for a device token; `null` if unknown or expired */
  async redeem(code: string, now = Date.now(), userAgent?: string): Promise<string | null> {
    const entry = this.codes.get(code);
    this.codes.delete(code);
    if (!entry || entry.expires < now) return null;
    return this.issue(entry.certHash, entry.name, userAgent);
  }

  /**
   * New request from a browser at `address`: one 6-digit code per target (ADR-0012).
   * The caller delivers the codes to the plugins; the browser only gets the request ID.
   */
  requestCodes(
    address: string,
    targets: { certHash: string; name: string }[],
    now = Date.now(),
  ): { request: string; codes: { certHash: string; code: string }[] } | "no-plugin" | "rate-limited" {
    for (const [id, r] of this.requests) if (r.expires < now) this.requests.delete(id);
    if (targets.length === 0) return "no-plugin";
    if (this.codeRequests.over(address, now)) return "rate-limited";
    const codes = new Map<string, { certHash: string; name: string }>();
    for (const t of targets) {
      let code: string;
      do code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      while (codes.has(code));
      codes.set(code, t);
    }
    const request = randomBytes(16).toString("base64url");
    this.requests.set(request, { codes, expires: now + CODE_REQUEST_TTL_MS, attempts: 0 });
    return { request, codes: [...codes].map(([code, t]) => ({ certHash: t.certHash, code })) };
  }

  /** code entered on the page → device token; after 5 wrong attempts the request is void */
  async confirmCode(request: string, code: string, now = Date.now(), userAgent?: string): Promise<string | "wrong-code" | "expired"> {
    const r = this.requests.get(request);
    if (!r || r.expires < now) {
      this.requests.delete(request);
      return "expired";
    }
    const target = r.codes.get(code);
    if (!target) {
      r.attempts++;
      if (r.attempts < CODE_ATTEMPTS) return "wrong-code";
      this.requests.delete(request);
      return "expired";
    }
    this.requests.delete(request);
    return this.issue(target.certHash, target.name, userAgent);
  }

  private async issue(certHash: string, name: string, userAgent?: string): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    await this.keyStore.issue({ tokenSha256: sha256(token), certHash, name, device: deviceLabel(userAgent) });
    return token;
  }

  /** a web UI connected with this token: note when, and the device if not known yet (keys from before ADR-0015) */
  async touch(token: string | undefined, userAgent: string | undefined): Promise<void> {
    const entry = this.entry(token);
    if (entry) await this.keyStore.touch(entry.tokenSha256, deviceLabel(userAgent));
  }

  /**
   * Keys of `certHash` from the last 30 days that a plugin connection from `address` has not been told about yet;
   * they count as told from now on (ADR-0017). A forger who received the first notice cannot hide the key from the
   * real user's plugin at another address.
   */
  takeUnnoticedKeys(certHash: string, address: string): Promise<{ device: string; created: number }[]> {
    return this.keyStore.notice(certHash, address);
  }

  /** public name of the key behind a token, null if unknown */
  keyIdOf(token: string | undefined): string | null {
    const e = this.entry(token);
    return e ? keyId(e.tokenSha256) : null;
  }

  /** the public names of every key */
  keyIds(): Set<string> {
    return new Set((this.keyStore.all() ?? []).map((k) => keyId(k.tokenSha256)));
  }

  /** every key, grouped by person (certificate hash), newest first; `current`: the key of the asking browser */
  keys(current: string | null = null): { certHash: string; name: string; keys: DeviceKey[] }[] {
    const holders = new Map<string, { certHash: string; name: string; keys: DeviceKey[]; latest: number }>();
    for (const e of this.keyStore.all() ?? []) {
      const created = Number(e.createdUnixMs);
      const h = holders.get(e.certHash) ?? { certHash: e.certHash, name: e.name, keys: [], latest: -Infinity };
      if (created > h.latest) Object.assign(h, { name: e.name, latest: created }); // the name at the latest pairing
      const id = keyId(e.tokenSha256);
      h.keys.push({ id, device: e.device, created, lastUsed: e.lastUsedUnixMs ? Number(e.lastUsedUnixMs) : null, current: id === current });
      holders.set(e.certHash, h);
    }
    return [...holders.values()].map(({ latest: _latest, ...h }) => ({ ...h, keys: h.keys.sort((a, b) => b.created - a.created) }));
  }

  /** revoke a key by its public name; the foundation checks that the actor owns it or has Write on the root */
  async revokeKey(id: string, actor: KeyActor): Promise<KeyEntry | "not-found" | "forbidden"> {
    return this.keyStore.revoke({ id, actor });
  }

  certHashOf(token: string | undefined): string | null {
    return this.entry(token)?.certHash ?? null;
  }

  /** logging out: whoever holds the token may */
  async revoke(token: string): Promise<void> {
    await this.keyStore.revoke({ tokenSha256: sha256(token) });
  }
}

/** PairingService on the node's socket; the keys come with the snapshot */
export class FoundationKeys implements KeyStore {
  private readonly client: Client<typeof PairingService>;
  private readonly o: { transport: Transport; keys: () => readonly KeyEntry[] | null; caughtUp: (index: bigint) => Promise<void> };

  constructor(o: { transport: Transport; keys: () => readonly KeyEntry[] | null; caughtUp: (index: bigint) => Promise<void> }) {
    this.o = o;
    this.client = createClient(PairingService, o.transport);
  }

  all(): readonly KeyEntry[] | null {
    return this.o.keys();
  }

  async issue(key: { tokenSha256: string; certHash: string; name: string; device: string }): Promise<void> {
    const res = await this.client.issueKey(key);
    await this.o.caughtUp(res.position?.appliedIndex ?? 0n);
  }

  async touch(tokenSha256: string, device: string): Promise<void> {
    await this.client.touchKey({ tokenSha256, device });
  }

  async notice(certHash: string, address: string): Promise<{ device: string; created: number }[]> {
    const res = await this.client.noticeKeys({ certHash, address });
    return res.keys.map((k) => ({ device: k.device, created: Number(k.createdUnixMs) }));
  }

  async revoke(key: { tokenSha256: string } | { id: string; actor: KeyActor }): Promise<KeyEntry | "not-found" | "forbidden"> {
    try {
      const res = await this.client.revokeKey("id" in key ? { actor: key.actor, key: { case: "id", value: key.id } } : { key: { case: "tokenSha256", value: key.tokenSha256 } });
      await this.o.caughtUp(res.position?.appliedIndex ?? 0n);
      return res.key!;
    } catch (e) {
      if (e instanceof ConnectError && e.code === Code.NotFound) return "not-found";
      if (e instanceof ConnectError && e.code === Code.PermissionDenied) return "forbidden";
      throw e;
    }
  }
}

/** the service's former tokens.json, as it was written */
interface TokenFileEntry {
  certHash?: string;
  name?: string;
  created?: string;
  device?: string;
  lastUsed?: string;
  noticed?: string[];
}

const ms = (iso: string | undefined): bigint => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? BigInt(t) : 0n;
};

/**
 * The keys of tokens.json once into the foundation (ADR-0038), then the file is renamed to tokens.json.imported.
 * null without the file; the number taken over otherwise (0 when the foundation keeps keys already).
 */
export async function importTokenFile(file: string, transport: Transport): Promise<number | null> {
  if (!existsSync(file)) return null;
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, TokenFileEntry>;
  const keys = Object.entries(raw).map(([tokenSha256, e]) => ({
    key: { tokenSha256, certHash: e.certHash ?? "", name: e.name ?? "", createdUnixMs: ms(e.created), device: e.device ?? "", lastUsedUnixMs: ms(e.lastUsed) },
    noticed: e.noticed ?? [],
    neverNotice: !Array.isArray(e.noticed),
  }));
  let imported = 0;
  try {
    imported = (await createClient(PairingService, transport).importKeys({ keys })).imported;
  } catch (e) {
    if (!(e instanceof ConnectError && e.code === Code.FailedPrecondition)) throw e;
  }
  renameSync(file, `${file}.imported`);
  return imported;
}
