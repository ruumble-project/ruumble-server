/**
 * Ruumble service (AP5). Configuration via environment variables (ADR-0008):
 *
 *   FOUNDATION_SOCKET (/run/ruumble/foundation.sock)  the foundation node's API socket (site office ADR-0031, ADR-0038)
 *   PUBLIC_URL                                   optional base URL for pairing links; unset: the address the plugin connected to
 *   PORT (64080), HOST (0.0.0.0)                 HTTP/WebSocket
 *   WEB_DIST                                     built web UI (web/dist)
 *   DATA_DIR (./data)                            the former tokens.json, equipment.json, taskboard.json,
 *                                                board.sqlite and board/: taken over by the foundation once
 *                                                and renamed *.imported (site office ADR-0038)
 *   PLUGIN_BUNDLE, PLUGIN_BUNDLE_DIR             optional: .mumble_plugin for /download (file or directory)
 *   ADDRESS_CHECK (warn)                         off | warn | enforce (ADR-0004; behind hairpin NAT only warn works, P7)
 *   TRUST_PROXY (false)                          behind a reverse proxy: its address(es) or CIDR, comma-separated (then
 *                                                X-Forwarded-For/-Proto/-Host count only from there, ADR-0017); true trusts
 *                                                every sender and is only right if nothing else reaches the port
 *   PREVIEW (false)                              true: building visible read-only without pairing
 *   CLIENT_RELEASE_CHECK (on)                    on | off: ask GitHub every hour for the latest Ruumble Client release,
 *                                                so the web UI inside an older client says that a newer one is out (#18)
 *   LOG_LEVEL (info)                             Fastify/pino logging
 *   BUILD_VERSION                                set by the image build: the exact build (git describe), shown instead of
 *                                                the package version under /api/version and in the log
 *
 * The board, its files and the building settings are kept by the foundation (site office ADR-0038); back up its
 * data directory. RETENTION_DAYS, BOARD_QUOTA_MB and TUBE_MAIL_MBIT are gone: the building maintenance sets them.
 */
import { existsSync, readdirSync } from "node:fs";
import { watchClientRelease } from "./clientRelease.ts";
import { basename, resolve } from "node:path";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { BuildingSettings, PAIR_ERROR_STATUS, PairConfirm, type Versions } from "@ruumble/protocol";
import type { WebSocket } from "ws";
import pkg from "../package.json" with { type: "json" };
import { Gate } from "./access.ts";
import { AvatarCache } from "./avatars.ts";
import { careRoutes } from "./board/care.ts";
import { FoundationBoard } from "./board/board.ts";
import { boardEventHandler } from "./board/events.ts";
import { importBoardFiles } from "./board/import.ts";
import { boardRoutes } from "./board/routes.ts";
import { Hub, personIdOf, type AddressCheck } from "./hub.ts";
import { keepAlive } from "./keepalive.ts";
import { keyRoutes } from "./keys.ts";
import { maintenanceRoutes } from "./maintenance.ts";
import { nudgeRoutes } from "./nudge.ts";
import { FoundationLive } from "./foundation.ts";
import { originGuard } from "./origin.ts";
import { FoundationKeys, Pairing, importTokenFile } from "./pairing.ts";
import { FoundationStatuses, statusRoutes } from "./status.ts";
import { chatRoutes } from "./chat.ts";
import { Equipments, equipmentRoutes, foundationSetter, importEquipmentFile } from "./equipment.ts";
import { taskEventHandler } from "./taskboard/announce.ts";
import { forgottenText } from "./taskboard/notify.ts";
import { taskBoardRoutes } from "./taskboard/routes.ts";
import { Tasks, importTaskFile } from "./taskboard/tasks.ts";
import { TubeMail, tubeRoutes } from "./tube.ts";

const env = process.env;
const bool = (key: string) => env[key] === "true" || env[key] === "1";
/** TRUST_PROXY: false, true, or the proxy's addresses / CIDR ranges (ADR-0017) */
function trustProxyOf(value: string | undefined): boolean | string[] {
  const v = value?.trim() ?? "";
  if (v === "" || v === "false" || v === "0") return false;
  if (v === "true" || v === "1") return true;
  return v.split(",").map((a) => a.trim()).filter(Boolean);
}

const dataDir = resolve(env.DATA_DIR ?? "data");

const config = {
  foundationSocket: env.FOUNDATION_SOCKET ?? "/run/ruumble/foundation.sock",
  publicUrl: env.PUBLIC_URL ? env.PUBLIC_URL.replace(/\/$/, "") : undefined,
  port: Number(env.PORT ?? 64080),
  host: env.HOST ?? "0.0.0.0",
  webDist: resolve(env.WEB_DIST ?? new URL("../../web/dist", import.meta.url).pathname),
  pluginBundle: env.PLUGIN_BUNDLE
    ? resolve(env.PLUGIN_BUNDLE)
    : env.PLUGIN_BUNDLE_DIR && existsSync(env.PLUGIN_BUNDLE_DIR)
      ? (readdirSync(env.PLUGIN_BUNDLE_DIR).filter((f) => f.endsWith(".mumble_plugin")).sort().map((f) => resolve(env.PLUGIN_BUNDLE_DIR!, f)).pop() ?? null)
      : null,
  addressCheck: (env.ADDRESS_CHECK ?? "warn") as AddressCheck,
  trustProxy: trustProxyOf(env.TRUST_PROXY),
  preview: bool("PREVIEW"),
};

const app = Fastify({ logger: { level: env.LOG_LEVEL ?? "info" }, trustProxy: config.trustProxy });
const log = (msg: string, extra?: Record<string, unknown>) => app.log.info(extra ?? {}, msg);
if (config.trustProxy === true) {
  app.log.warn("TRUST_PROXY=true trusts X-Forwarded-For from every sender; set the proxy's address instead (ADR-0017)");
}

/** the former tokens.json is taken over first; until then, and until the first snapshot, nobody is told they are not paired */
let keysImported = false;
/** the Watch on the foundation is open; when the last snapshot came; whether the node is outside the majority */
let connected = false;
let lastSnapshot = 0;
let minority = false;
let lastError: string | null = null;

// the live state from the foundation (ADR-0038): a snapshot after every change, opened again when it breaks
const source: FoundationLive = new FoundationLive({
  socket: config.foundationSocket,
  onChange: (state) => {
    lastSnapshot = Date.now();
    lastError = null;
    avatars.sync(state.users.flatMap((u) => (u.userId === null ? [] : [u.userId])), (id) => state.textureHashes.get(id));
    hub.setState(state);
    if (pairing.ready) hub.keysPresent(pairing.keyIds());
  },
  onConnected: (up) => {
    connected = up;
    if (up) log("Foundation connected", { socket: config.foundationSocket });
    else app.log.warn({ socket: config.foundationSocket }, "Foundation connection lost, reconnecting");
  },
  onMinority: (outside) => {
    minority = outside;
    if (outside) app.log.warn("The foundation node is outside the majority: changes are refused until it is back");
  },
  // the task board's events: plaques in the web UIs, lines in the Mumble logs (announce.ts)
  onTaskEvent: (e) => taskEvents(e),
  onBoardEvent: (e) => void boardEvents(e).catch(() => {}),
  onError: (e) => {
    lastError = String(e);
    app.log.warn({ error: lastError, socket: config.foundationSocket }, "Foundation unreachable, retrying");
  },
});
// keys of paired browsers: kept by the foundation, every snapshot carries them (ADR-0038)
const pairing = new Pairing(new FoundationKeys({ transport: source.transport, keys: () => (keysImported ? (source.state?.keys ?? null) : null), caughtUp: (i) => source.caughtUp(i) }));
const avatars: AvatarCache = new AvatarCache({ fetch: (id) => source.texture(id), onChange: () => hub.rebroadcast() });
const hub: Hub = new Hub({
  source,
  pairing,
  publicUrl: config.publicUrl,
  addressCheck: config.addressCheck,
  preview: config.preview,
  log,
  // the plugin may register before the snapshot with its session arrives
  refresh: () => source.next(),
  avatarVersion: (id) => avatars.version(id),
  equipment: () => equipment.all(),
  taskboards: () => equipment.withTaskBoard().map((channelId) => ({ channelId, summary: tasks.summary(channelId) })),
});
source.start();
// statuses (B, ADR-0018) are kept by the foundation and come with every snapshot (ADR-0038)
const statuses = new FoundationStatuses(source.transport);
// room equipment (#29): kept by the foundation, which checks Write; every snapshot carries it (ADR-0038)
const equipment: Equipments = new Equipments({
  all: () => source.state?.equipment ?? {},
  set: foundationSetter(source.transport),
  nextSnapshot: (ms) => source.next(ms),
});
// the task board (#29): kept by the foundation, which holds the rules and checks room, Enter and Write (ADR-0038)
const tasks: Tasks = new Tasks({ requests: () => source.state?.taskRequests ?? [], transport: source.transport, caughtUp: (i) => source.caughtUp(i) });
const taskEvents = taskEventHandler(hub, tasks);
// the board (ADR-0011), its care and the building settings: kept by the foundation (ADR-0038)
const board = new FoundationBoard({ transport: source.transport });
const boardEvents = boardEventHandler(hub, board);
/** the settings read most often (tube mail's bandwidth), kept for a minute */
let settings: BuildingSettings | null = null;
const refreshSettings = () => board.settings().then((s) => void (settings = s), () => {});
const settingsTimer = setInterval(refreshSettings, 60_000);
void source.next(10_000).then(refreshSettings);
// the service's former tokens.json comes over once, before anyone's cookie is checked; tried until it worked
void (async () => {
  for (;;) {
    if (!source.state) await source.next(10_000);
    try {
      const keys = await importTokenFile(resolve(dataDir, "tokens.json"), source.transport);
      if (keys !== null) {
        log("Keys taken over by the foundation", { keys });
        await source.next(2000);
      }
      keysImported = true;
      return void importRest();
    } catch (e) {
      app.log.warn({ error: String(e) }, "Keys not taken over yet; trying again");
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
})();
// the service's former equipment.json, taskboard.json and board come over once, after the keys: the task board's
// file names people by person id, and the paired people give their certificates back
async function importRest(): Promise<void> {
  try {
    const imported = await importEquipmentFile(resolve(dataDir, "equipment.json"), source.transport);
    if (imported !== null) log("Equipment taken over by the foundation", { channels: imported });
    // the task board's file names people by person id; the paired people give their certificates back
    const certOf = new Map(pairing.keys().map((k) => [personIdOf(k.certHash), k.certHash] as const));
    const requests = await importTaskFile(resolve(dataDir, "taskboard.json"), source.transport, (person) => certOf.get(person) ?? null);
    if (requests !== null) log("Task board taken over by the foundation", { requests });
    const boardDone = await importBoardFiles(dataDir, source.transport);
    if (boardDone) log("Board taken over by the foundation", { ...boardDone });
  } catch (e) {
    app.log.warn({ error: String(e) }, "Equipment, task board or board not taken over yet; trying again at the next start");
  }
}

// ---------------------------------------------------------------- HTTP

await app.register(fastifyWebsocket, { options: { maxPayload: 64 * 1024 } });

// only the service's own pages may use the cookie, and no web page may pose as a plugin (ADR-0017)
app.addHook("onRequest", originGuard(config.publicUrl, (msg, extra) => app.log.warn(extra, msg)));

// Content-Security-Policy for the web UI (ADR-0011): no foreign sources, no inline scripts
app.addHook("onSend", async (_req, reply, payload) => {
  const type = String(reply.getHeader("content-type") ?? "");
  if (type.startsWith("text/html")) {
    reply.header(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    reply.header("X-Content-Type-Options", "nosniff");
  }
  return payload;
});

const TOKEN_COOKIE = "ruumble_token";
const cookieOf = (header: string | undefined, name: string) =>
  header?.split(";").map((c) => c.trim().split("=")).find(([k]) => k === name)?.[1];
const tokenOf = (cookieHeader: string | undefined) => cookieOf(cookieHeader, TOKEN_COOKIE);
// who is asking, their Write permission, and how a refusal looks: one gate for every REST module (access.ts)
const gate = new Gate({ hub, source, certHashOf: (cookieHeader) => pairing.certHashOf(tokenOf(cookieHeader)) });

function wire(socket: WebSocket, handler: { onMessage(raw: string): unknown; onClose(): void }) {
  keepAlive(socket);
  socket.on("message", (data) => void handler.onMessage(String(data)));
  socket.on("close", () => handler.onClose());
  socket.on("error", () => handler.onClose());
}
const conn = <T>(socket: WebSocket) => ({
  send: (msg: T) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(msg)),
  close: (code: number, reason: string) => socket.close(code, reason),
});

// The plugin reaches the service at the address from the root channel description, the same one users open.
// Behind a reverse proxy, protocol and host come from X-Forwarded-Proto/-Host (TRUST_PROXY).
const baseUrlOf = (req: FastifyRequest) => `${req.protocol}://${req.host}`;

app.get("/ws/plugin", { websocket: true }, (socket, req) => {
  wire(socket, hub.pluginConnected(conn(socket), req.ip, baseUrlOf(req)));
});

app.get("/ws/ui", { websocket: true }, (socket, req) => {
  const token = tokenOf(req.headers.cookie);
  // the keys are not known yet (no snapshot, or tokens.json still being taken over): try again in a moment
  if (!pairing.ready) return socket.close(1013, "try-again");
  // key cabinet: last used, device (ADR-0015)
  pairing.touch(token, req.headers["user-agent"]).catch((e: unknown) => app.log.warn({ error: String(e) }, "Key not touched"));
  wire(socket, hub.uiConnected(conn(socket), pairing.certHashOf(token), pairing.keyIdOf(token)));
});

app.get<{ Querystring: { code?: string } }>("/pair", async (req, reply) => {
  const token = req.query.code ? await pairing.redeem(req.query.code, Date.now(), req.headers["user-agent"]) : null;
  if (!token) {
    // language like the web UI: German if the browser prefers it, otherwise English
    const de = /^\s*de\b/i.test(String(req.headers["accept-language"] ?? "").split(",").find((l) => /^\s*(de|en)\b/i.test(l)) ?? "");
    const text = de
      ? "Der Kopplungslink ist ungültig oder abgelaufen. Öffne Ruumble und kopple diesen Browser mit einem Code aus dem Mumble-Protokoll."
      : "The pairing link is invalid or has expired. Open Ruumble and pair this browser with a code from the Mumble log.";
    return reply
      .code(400)
      .type("text/html; charset=utf-8")
      .send(`<!doctype html><html lang="${de ? "de" : "en"}"><meta charset="utf-8"><p>${text}</p><p><a href="/">Ruumble</a></p></html>`);
  }
  setTokenCookie(req, reply, token);
  hub.keyIssued(pairing.certHashOf(token)!); // the owner learns about it in the Mumble log (ADR-0017)
  return reply.redirect("/");
});

function setTokenCookie(req: FastifyRequest, reply: FastifyReply, token: string): void {
  const secure = (config.publicUrl ?? baseUrlOf(req)).startsWith("https://") ? "; Secure" : "";
  reply.header("Set-Cookie", `${TOKEN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`);
}

// pairing further browsers with a code from the Mumble log (ADR-0012)
app.post("/api/pair/request", async (req, reply) => {
  const result = hub.requestPairing(req.ip);
  return typeof result === "string" ? reply.code(PAIR_ERROR_STATUS[result]).send({ error: result }) : result;
});
app.post("/api/pair/confirm", async (req, reply) => {
  const body = PairConfirm.safeParse(req.body);
  if (!body.success) return reply.code(400).send({ error: "invalid" });
  const result = await pairing.confirmCode(body.data.request, body.data.code, Date.now(), req.headers["user-agent"]);
  if (result === "wrong-code" || result === "expired") return reply.code(PAIR_ERROR_STATUS[result]).send({ error: result });
  setTokenCookie(req, reply, result);
  hub.keyIssued(pairing.certHashOf(result)!);
  return { ok: true };
});

// key cabinet: the own paired browsers, everyone's for admins (ADR-0015)
await app.register(keyRoutes, {
  pairing,
  hub,
  gate,
  tokenOf,
  clearCookie: (reply) => void reply.header("Set-Cookie", `${TOKEN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`),
  log,
});

// the own status, shown to everyone at the avatar (B, ADR-0018)
await app.register(statusRoutes, { statuses, gate });
// nudge a deafened person in the own room (ADR-0020)
await app.register(nudgeRoutes, { hub, gate });
// direct messages between two people, wherever they are; passed on, never stored (ADR-0021)
await app.register(chatRoutes, { hub, gate });
// tube mail: files passed through from one person to others, never stored (ADR-0022)
const tubeMail = new TubeMail({ hub, bytesPerSecond: () => ((settings?.tubeMailMbit ?? 16) * 1_000_000) / 8 });
hub.watchUis(tubeMail);
await app.register(tubeRoutes, { mail: tubeMail, gate });

// room equipment and the task board for asking for help (#29)
await app.register(equipmentRoutes, { equipment, hub, gate });
await app.register(taskBoardRoutes, { tasks, equipment, hub, gate });

// building maintenance: settings that used to be fixed (ADR-0016)
await app.register(maintenanceRoutes, { board, gate, log: (msg, extra) => (log(msg, extra), void refreshSettings()) });

app.post("/logout", async (req, reply) => {
  const token = tokenOf(req.headers.cookie);
  if (token) await pairing.revoke(token).catch((e: unknown) => app.log.warn({ error: String(e) }, "Key not removed at logout"));
  reply.header("Set-Cookie", `${TOKEN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  return { ok: true };
});

// avatar images (AP9): only for paired web UIs or in preview; URL is versioned (?v=)
app.get<{ Params: { userId: string } }>("/avatar/:userId", async (req, reply) => {
  if (!hub.canView(gate.certHash(req))) return reply.code(401).send();
  const avatar = /^\d+$/.test(req.params.userId) ? avatars.get(Number(req.params.userId)) : null;
  if (!avatar) return reply.code(404).send();
  return reply
    .header("Content-Type", avatar.mime)
    .header("X-Content-Type-Options", "nosniff")
    .header("Cache-Control", "private, max-age=86400, immutable")
    .send(Buffer.from(avatar.bytes));
});

// the notice in the Mumble log of the other people present (AP11.4) comes with the foundation's event (events.ts)
await app.register(boardRoutes, { board, hub, gate });
// care of the stored data: the plants (ADR-0014)
await app.register(careRoutes, {
  board,
  hub,
  gate,
  log,
  tasksOf: (channelId) => tasks.count(channelId),
});
// a helper who left: the asker is asked whether it is done; the foundation clears done requests itself (ADR-0038)
const taskTimer = setInterval(() => {
  for (const r of tasks.forgotten((person) => hub.personById(person) !== null)) {
    const asker = hub.personById(r.asker.person);
    if (!asker || !r.helper) continue;
    void tasks.markReminded(r.id).then((mine) => {
      if (mine) asker.notify(forgottenText(r.helper!.name, r.text, hub.channelName(r.channelId), asker.locale));
    }, () => {});
  }
}, 5 * 60_000);
// the board's retention, quota and removed rooms are the foundation leader's (ADR-0038)

// 503 while the foundation is out of reach or outside the majority: a proxy in front of two services then sends
// everyone to the other one (site office ADR-0039, step 3)
app.get("/healthz", async (_req, reply) => {
  return reply.code(connected && !minority ? 200 : 503).send({
    foundation: connected ? (minority ? "minority" : "ok") : "lost",
    lastSnapshot: lastSnapshot ? new Date(lastSnapshot).toISOString() : null,
    lastError,
    plugins: hub.pluginCount,
    mumbleServer: hub.serverVersion,
    clients: hub.clientVersions(),
    board: await board.stats().then((st) => ({ usedMB: Math.round(st.usedBytes / 1024 / 1024), quotaMB: settings?.quotaMB ?? null }), () => null),
  });
});

// shown on the notice pages of the web UI; the plugin version comes from the bundle's file name (ruumble-<version>.mumble_plugin)
const versions: Versions = {
  service: env.BUILD_VERSION || pkg.version,
  plugin: config.pluginBundle && existsSync(config.pluginBundle) ? (/-(\d+\.\d+\.\d+)\.mumble_plugin$/.exec(config.pluginBundle)?.[1] ?? null) : null,
  client: null,
};
// the latest Ruumble Client release, for "a newer client is out" in the web UI (#18)
if ((env.CLIENT_RELEASE_CHECK ?? "on").toLowerCase() !== "off") {
  watchClientRelease((release) => (versions.client = release), { log });
}
app.get("/api/version", async () => versions);

if (config.pluginBundle && existsSync(config.pluginBundle)) {
  const file = config.pluginBundle;
  app.get("/download", async (_req, reply) =>
    reply.header("Content-Disposition", `attachment; filename="${basename(file)}"`).sendFile(basename(file), resolve(file, "..")),
  );
}

if (existsSync(config.webDist)) {
  await app.register(fastifyStatic, { root: config.webDist, wildcard: false });
} else {
  app.log.warn({ webDist: config.webDist }, "Web UI not found (pnpm -F @ruumble/web build)");
}

await app.listen({ port: config.port, host: config.host });
log("Ruumble started", { version: versions.service });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    source.stop();
    clearInterval(settingsTimer);
    clearInterval(taskTimer);
    await app.close();
    process.exit(0);
  });
}
