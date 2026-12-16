/**
 * Keys of paired browsers in memory, with the rules the foundation applies (PairingService): last used at most
 * hourly, the device label only for a key without one, a new key told to each plugin address for 30 days.
 * `admins` stands for the foundation's check of Write on the root channel.
 */
import type { KeyActor, KeyEntry, KeyStore } from "../../src/pairing.ts";

const HOUR = 60 * 60_000;
const NOTICE_MS = 30 * 86_400_000;

export class MemoryKeys implements KeyStore {
  readonly entries = new Map<string, KeyEntry & { noticed: string[] | null }>();
  /** certificate hash → sessions with Write on the root */
  readonly admins = new Set<string>();
  now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  all(): readonly KeyEntry[] {
    return [...this.entries.values()].sort((a, b) => Number(a.createdUnixMs - b.createdUnixMs));
  }

  async issue(key: { tokenSha256: string; certHash: string; name: string; device: string }): Promise<void> {
    const at = BigInt(this.now());
    this.entries.set(key.tokenSha256, { ...key, createdUnixMs: at, lastUsedUnixMs: at, noticed: [] });
  }

  async touch(tokenSha256: string, device: string): Promise<void> {
    const e = this.entries.get(tokenSha256);
    if (!e) return;
    const now = BigInt(this.now());
    if (now - e.lastUsedUnixMs >= BigInt(HOUR)) e.lastUsedUnixMs = now;
    if (!e.device) e.device = device;
  }

  async notice(certHash: string, address: string): Promise<{ device: string; created: number }[]> {
    const now = this.now();
    const found: { device: string; created: number }[] = [];
    for (const e of this.all() as (KeyEntry & { noticed: string[] | null })[]) {
      const created = Number(e.createdUnixMs);
      if (e.certHash !== certHash || !e.noticed || e.noticed.includes(address) || now - created > NOTICE_MS) continue;
      e.noticed = [...e.noticed, address].slice(-5);
      found.push({ device: e.device, created });
    }
    return found;
  }

  async revoke(key: { tokenSha256: string } | { id: string; actor: KeyActor }): Promise<KeyEntry | "not-found" | "forbidden"> {
    const e = "id" in key ? [...this.entries.values()].find((x) => x.tokenSha256.slice(0, 16) === key.id) : this.entries.get(key.tokenSha256);
    if (!e) return "not-found";
    if ("id" in key && e.certHash !== key.actor.certHash && !(key.actor.session && this.admins.has(key.actor.certHash))) return "forbidden";
    this.entries.delete(e.tokenSha256);
    return e;
  }
}
