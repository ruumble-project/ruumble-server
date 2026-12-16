import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import type { BridgeToPlugin, BridgeToUi, Snapshot, StatusView } from "@ruumble/protocol";
import { Gate } from "../src/access.ts";
import { Hub } from "../src/hub.ts";
import { Pairing } from "../src/pairing.ts";
import { MemoryKeys } from "./support/memoryKeys.ts";
import { FoundationStatuses, normalizeStatus, statusRoutes, type Statuses } from "../src/status.ts";
import { StatusService, StatusViewSchema } from "../src/gen/ruumble/foundation/v1/status_pb.js";
import { FakeLive, FakeSource, recorder } from "./fake.ts";

const A = "a".repeat(40), B = "b".repeat(40);

/** stands in for the foundation's StatusService: keeps the statuses in the fake building and sends a new snapshot */
class FakeStatuses implements Statuses {
  recent: Record<string, string[]> = {};
  private readonly source: FakeSource;
  private readonly changed: () => Promise<void>;
  constructor(source: FakeSource, changed: () => Promise<void>) {
    this.source = source;
    this.changed = changed;
  }
  async view(h: string): Promise<StatusView> {
    return { current: this.source.statuses[h] ?? null, recent: this.recent[h] ?? [] };
  }
  async set(h: string, text: string, minutes: number | null): Promise<StatusView> {
    const clean = normalizeStatus(text);
    this.source.statuses[h] = { text: clean, until: minutes === null ? null : Date.now() + minutes * 60_000 };
    this.recent[h] = [clean, ...(this.recent[h] ?? []).filter((r) => r !== clean)].slice(0, 5);
    await this.changed();
    return this.view(h);
  }
  async clear(h: string): Promise<StatusView> {
    delete this.source.statuses[h];
    await this.changed();
    return this.view(h);
  }
}

describe("REST /api/status and the snapshot (B, ADR-0018)", () => {
  async function setup() {
    const source = new FakeSource();
    const pairing = new Pairing(new MemoryKeys());
    const hub = new Hub({ source, pairing, publicUrl: "http://r", addressCheck: "off", preview: false });
    const live = new FakeLive(source, { onChange: (s) => hub.setState(s) });
    await live.poll();
    const statuses = new FakeStatuses(source, () => live.poll());
    const plugins = Object.fromEntries(
      await Promise.all(
        ([[7, A], [8, B]] as const).map(async ([session, hash]) => {
          const plugin = hub.pluginConnected(recorder<BridgeToPlugin>().conn, "x");
          await plugin.onMessage(JSON.stringify({ v: 1, type: "hello", session, certHash: hash, pluginVersion: "0", paired: true }));
          return [hash, plugin] as const;
        }),
      ),
    );
    const anna = (await pairing.redeem(pairing.createCode(A, "Anna")))!;
    const app = Fastify();
    await app.register(statusRoutes, { statuses, gate: new Gate({ hub, source, certHashOf: (cookie) => pairing.certHashOf(cookie) }), writesPerMinute: 3 });
    const ben = recorder<BridgeToUi>();
    hub.uiConnected(ben.conn, B);
    const statusIn = (r: typeof ben, session: number) => (r.last("snapshot") as Snapshot).users.find((u) => u.session === session)?.status;
    return { app, anna, ben, plugins, statusIn, hub, source, live };
  }

  it("set, everyone sees it at the person, cleared again", async () => {
    const { app, anna, ben, statusIn } = await setup();
    expect((await app.inject({ url: "/api/status" })).statusCode).toBe(401);
    const put = await app.inject({ method: "PUT", url: "/api/status", headers: { cookie: anna }, payload: { text: " Lunch ", minutes: 60 } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ current: { text: "Lunch" }, recent: ["Lunch"] });
    expect(statusIn(ben, 7)).toEqual(put.json().current);
    expect(statusIn(ben, 8)).toBeUndefined();
    expect((await app.inject({ url: "/api/status", headers: { cookie: anna } })).json()).toEqual(put.json());
    const del = await app.inject({ method: "DELETE", url: "/api/status", headers: { cookie: anna } });
    expect(del.json()).toEqual({ current: null, recent: ["Lunch"] });
    expect(statusIn(ben, 7)).toBeUndefined();
  });

  it("invalid texts and durations, rate limit", async () => {
    const { app, anna } = await setup();
    const put = (payload: unknown) => app.inject({ method: "PUT", url: "/api/status", headers: { cookie: anna }, payload: payload as object });
    expect((await put({ text: "  \n ", minutes: 60 })).statusCode).toBe(400);
    expect((await put({ text: "x".repeat(81), minutes: 60 })).statusCode).toBe(400);
    expect((await put({ text: "Lunch", minutes: 0 })).statusCode).toBe(400);
    expect((await put({ text: "Lunch" })).statusCode).toBe(400);
    for (let i = 0; i < 3; i++) expect((await put({ text: `S${i}`, minutes: null })).statusCode).toBe(200);
    expect((await put({ text: "S4", minutes: null })).statusCode).toBe(429);
  });

  it("shown only while the plugin is connected, like \"uses Ruumble\"; everyone learns when it comes back", async () => {
    const { app, anna, ben, plugins, statusIn, hub } = await setup();
    await app.inject({ method: "PUT", url: "/api/status", headers: { cookie: anna }, payload: { text: "Lunch", minutes: null } });
    const user = (session: number) => (ben.last("snapshot") as Snapshot).users.find((u) => u.session === session);
    expect(user(7)?.ruumble).toBe(true); // uses Ruumble: plugin connected
    plugins[A]!.onClose();
    expect(statusIn(ben, 7)).toBeUndefined();
    expect(user(7)?.ruumble).toBeUndefined();
    await hub.pluginConnected(recorder<BridgeToPlugin>().conn, "x").onMessage(JSON.stringify({ v: 1, type: "hello", session: 7, certHash: A, pluginVersion: "0", paired: true }));
    expect(statusIn(ben, 7)).toEqual({ text: "Lunch", until: null });
    expect(user(7)?.ruumble).toBe(true);
  });

  it("a status that expires leaves with the foundation's next snapshot", async () => {
    const { ben, statusIn, source, live } = await setup();
    source.statuses[A] = { text: "Short", until: 1_900_000_000_000 };
    await live.poll();
    expect(statusIn(ben, 7)).toEqual({ text: "Short", until: 1_900_000_000_000 });
    delete source.statuses[A];
    await live.poll();
    expect(statusIn(ben, 7)).toBeUndefined();
  });
});

describe("FoundationStatuses: StatusService on the node", () => {
  const requests: unknown[] = [];
  const view = (current?: { text: string; untilUnixMs?: bigint }) => create(StatusViewSchema, { current, recent: current ? [current.text] : [] });
  const transport = createRouterTransport(({ service }) => {
    service(StatusService, {
      getStatus: (req) => (requests.push(req), { view: view() }),
      setStatus: (req) => {
        requests.push(req);
        if (req.text === "bad") throw new ConnectError("no", Code.InvalidArgument);
        if (req.text === "down") throw new ConnectError("minority", Code.Unavailable);
        return { view: view({ text: req.text, untilUnixMs: req.minutes === undefined ? undefined : 1_000n + BigInt(req.minutes) * 60_000n }) };
      },
      clearStatus: (req) => (requests.push(req), { view: create(StatusViewSchema, { recent: ["Lunch"] }) }),
    });
  });
  const statuses = new FoundationStatuses(transport);

  it("names the person as the actor, maps expiry and no expiry", async () => {
    expect(await statuses.view(A)).toEqual({ current: null, recent: [] });
    expect(await statuses.set(A, "Lunch", 2)).toEqual({ current: { text: "Lunch", until: 121_000 }, recent: ["Lunch"] });
    expect(await statuses.set(A, "Away", null)).toEqual({ current: { text: "Away", until: null }, recent: ["Away"] });
    expect(await statuses.clear(A)).toEqual({ current: null, recent: ["Lunch"] });
    expect(requests.map((r) => (r as { actor: { certHash: string } }).actor.certHash)).toEqual([A, A, A, A]);
    expect((requests[2] as { minutes?: number }).minutes).toBeUndefined();
  });

  it("refused as invalid → 400; the node unavailable → an error of the service", async () => {
    const app = Fastify();
    const gate = { certHash: () => A } as unknown as Gate;
    await app.register(statusRoutes, { statuses, gate });
    expect((await app.inject({ method: "PUT", url: "/api/status", payload: { text: "bad", minutes: null } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PUT", url: "/api/status", payload: { text: "down", minutes: null } })).statusCode).toBe(500);
  });
});

it("normalizeStatus: one line with single spaces", () => {
  expect(normalizeStatus("  In a\n meeting\t\u0007until 2  ")).toBe("In a meeting until 2");
});
