import { createHash } from "node:crypto";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRouterTransport } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { importBoardFiles } from "../src/board/import.ts";
import { BlobService } from "../src/gen/ruumble/foundation/v1/blob_pb.js";
import { BoardService, PostKind, type ImportBoardRequest } from "../src/gen/ruumble/foundation/v1/board_pb.js";
import { BoardStore } from "./support/boardStore.ts";

const A = "a".repeat(40), B = "b".repeat(40);

describe("taking the service's board over into the foundation (ADR-0038)", () => {
  it("files first, then posts with reactions, pin, origin, gone rooms, forgotten projects and settings; renamed after", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ruumble-import-"));
    let now = 1_000;
    const store = new BoardStore(dir, { now: () => now });
    store.syncChannels([{ id: 0, parent: null, name: "Root", temporary: false }, { id: 1, parent: 0, name: "1F", temporary: false }, { id: 2, parent: 1, name: "Office", temporary: false }, { id: 3, parent: 1, name: "Lab", temporary: false }]);
    const png = Buffer.from("not really a png, but bytes");
    const att = store.putFile(png, "image/png", { width: 2, height: 3 });
    const image = store.create({ channelId: 2, kind: "image", text: "", attachmentId: att.id, attachmentName: "pic.png", authorHash: A, authorName: "Anna" });
    const text = store.create({ channelId: 3, kind: "text", text: "in the lab", authorHash: B, authorName: "Ben", copiedFrom: { roomName: "Office", authorName: "Anna" } });
    store.react(image.id, "agree", true, { hash: B, name: "Ben" });
    store.pin(2, image.id, "Look", "Ben");
    store.forgetTickets(["ABC"]);
    store.saveSettings({ ...store.settingDefaults, retentionDays: 90 });
    now = 2_000;
    store.syncChannels([{ id: 0, parent: null, name: "Root", temporary: false }, { id: 1, parent: 0, name: "1F", temporary: false }, { id: 2, parent: 1, name: "Office", temporary: false }]); // the Lab is gone
    store.close();

    const uploads = new Map<string, Buffer>();
    let request: ImportBoardRequest | undefined;
    const transport = createRouterTransport(({ service }) => {
      service(BlobService, {
        putBlob: async (stream) => {
          const parts: Buffer[] = [];
          for await (const m of stream) if (m.part.case === "chunk") parts.push(Buffer.from(m.part.value));
          const data = Buffer.concat(parts);
          const hash = createHash("sha256").update(data).digest("hex");
          uploads.set(hash, data);
          return { hash, size: BigInt(data.length) };
        },
        getBlob: async function* () {},
      });
      service(BoardService, {
        importBoard: (req) => {
          request = req;
          return { posts: req.posts.length };
        },
      });
    });
    expect(await importBoardFiles(dir, transport)).toEqual({ posts: 2, files: 1, missing: 0 });
    expect(uploads.get(att.id)).toEqual(png);
    const r = request!;
    const [first, second] = r.posts;
    expect(first).toMatchObject({ id: image.id, channelId: 2, kind: PostKind.IMAGE, author: { certHash: A, name: "Anna" }, createdAtUnixMs: 1000n, attachment: { blobHash: att.id, name: "pic.png", mime: "image/png", width: 2, height: 3 } });
    expect(first!.reactions.map((x) => [x.kind, x.person?.name])).toEqual([["agree", "Ben"]]);
    expect(second).toMatchObject({ id: text.id, channelId: 3, copiedFrom: { roomName: "Office", authorName: "Anna" } });
    expect(r.pins.map((p) => [p.postId, p.title])).toEqual([[image.id, "Look"]]);
    expect(r.pinsChannelIds).toEqual([2]);
    expect(r.gone).toMatchObject([{ channelId: 3, gone: true, lastParent: 1, lastName: "Lab", goneAtUnixMs: 2000n }]);
    expect(r.forgotten.map((f) => f.project)).toEqual(["ABC"]);
    expect(r.settings).toMatchObject({ retentionDays: 90, quotaMb: 2048, notifyNewPosts: true });
    for (const name of ["board.sqlite", "board"]) {
      expect(existsSync(join(dir, name))).toBe(false);
      expect(existsSync(join(dir, `${name}.imported`))).toBe(true);
    }
    expect(await importBoardFiles(dir, transport)).toBeNull(); // nothing left to do
  });
});
