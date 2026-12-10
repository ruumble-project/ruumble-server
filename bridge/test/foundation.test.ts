import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Http2Server } from "node:http2";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { create } from "@bufbuild/protobuf";
import type { ConnectRouter } from "@connectrpc/connect";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import { FoundationLive, type ServerState } from "../src/foundation.ts";
import { LiveService, WatchResponseSchema, type WatchResponse } from "../src/gen/ruumble/foundation/v1/live_pb.js";
import { FakeSource } from "./fake.ts";

/** a node's API on a Unix socket that sends what the test pushes, one Watch at a time */
function fakeNode(socket: string) {
  let push: ((r: WatchResponse) => void) | null = null;
  let end: (() => void) | null = null;
  let watches = 0;
  const routes = (router: ConnectRouter) =>
    router.service(LiveService, {
      async *watch(_req, ctx) {
        watches++;
        const queue: WatchResponse[] = [];
        let wake: (() => void) | null = null;
        let ended = false;
        push = (r) => {
          queue.push(r);
          wake?.();
        };
        end = () => {
          ended = true;
          wake?.();
        };
        while (!ctx.signal.aborted && !ended) {
          if (queue.length) yield queue.shift()!;
          else await new Promise<void>((r) => (wake = r));
        }
      },
      async relay() {
        return {};
      },
    });
  const server: Http2Server = createServer(connectNodeAdapter({ routes }));
  return {
    listen: () => new Promise<void>((r) => server.listen(socket, r)),
    send: (r: WatchResponse) => push?.(r),
    /** the node ends the stream, as on a restart */
    drop: () => end?.(),
    get watches() {
      return watches;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(cond()).toBe(true);
};

describe("FoundationLive", () => {
  const cleanup: (() => unknown)[] = [];
  afterEach(async () => {
    for (const f of cleanup.splice(0).reverse()) await f();
  });

  it("follows the Watch over the socket, answers from the latest snapshot and opens it again when it breaks", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ruumble-foundation-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const node = fakeNode(join(dir, "foundation.sock"));
    await node.listen();
    cleanup.push(() => node.close());

    const states: ServerState[] = [];
    const connected: boolean[] = [];
    const minority: boolean[] = [];
    const live = new FoundationLive({
      socket: join(dir, "foundation.sock"),
      onChange: (s) => states.push(s),
      onConnected: (c) => connected.push(c),
      onMinority: (m) => minority.push(m),
      retryMs: 20,
    });
    live.start();
    cleanup.push(() => live.stop());

    const source = new FakeSource();
    source.writeOn = { 8: [2] };
    await until(() => node.watches === 1);
    node.send(create(WatchResponseSchema, { position: { term: BigInt(3) }, event: { case: "snapshot", value: source.snapshot() } }));
    await until(() => states.length === 1);
    expect(connected).toEqual([true]);
    expect(minority).toEqual([false]);
    expect(states[0]!.users.map((u) => u.name)).toEqual(["Anna", "Ben"]);
    expect(await live.certHash(7)).toBe("a".repeat(40));
    expect(await live.certHash(99)).toBeNull();
    expect(await live.canWrite(8, 2)).toBe(true);
    expect(await live.canWrite(8, 3)).toBe(false);

    // waiting for the next snapshot, as the hub does for a plugin whose session is not known yet
    const next = live.next(2000);
    source.users.push({ ...source.users[1]!, session: 9, name: "Cleo" });
    node.send(create(WatchResponseSchema, { position: { minority: true }, event: { case: "snapshot", value: source.snapshot() } }));
    await next;
    expect(live.state?.users.map((u) => u.session)).toEqual([7, 8, 9]);
    expect(minority).toEqual([false, true]);

    node.drop();
    await until(() => node.watches === 2);
    expect(connected).toEqual([true, false]);
    node.send(create(WatchResponseSchema, { position: {}, event: { case: "snapshot", value: source.snapshot() } }));
    await until(() => connected.length === 3);
    expect(connected).toEqual([true, false, true]);
  });

  it("next() gives up after its timeout", async () => {
    const live = new FoundationLive({ socket: "/nonexistent/foundation.sock", onChange: () => {} });
    const started = Date.now();
    await live.next(30);
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
  });
});
