import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { BoardRefused, CareView, FoundationBoard } from "../src/board/board.ts";
import { BlobService } from "../src/gen/ruumble/foundation/v1/blob_pb.js";
import { BoardService, PostKind, PostSchema, type CreatePostRequest } from "../src/gen/ruumble/foundation/v1/board_pb.js";
import { MaintenanceService } from "../src/gen/ruumble/foundation/v1/maintenance_pb.js";

const A = "a".repeat(40);
const anna = { certHash: A, session: 7, name: "Anna" };

describe("FoundationBoard: the board on the node (ADR-0038)", () => {
  const files = new Map<string, Buffer>();
  const created: CreatePostRequest[] = [];
  let version = 5n;
  const transport = createRouterTransport(({ service }) => {
    service(BoardService, {
      createPost: (req) => {
        created.push(req);
        return { position: { appliedIndex: 3n }, post: create(PostSchema, { id: "p1", channelId: req.channelId, kind: req.kind, text: req.text, attachment: req.attachment, author: { certHash: A, name: "Anna" }, createdAtUnixMs: 1n, updatedAtUnixMs: 1n }) };
      },
      updatePost: (req) => {
        if (req.version !== version) throw new ConnectError("changed", Code.FailedPrecondition);
        version++;
        return { post: create(PostSchema, { id: req.id, text: req.text, author: { certHash: A, name: "Anna" }, updatedAtUnixMs: version, updatedByName: "Anna", kind: PostKind.TEXT, reactions: [{ kind: "agree", person: { certHash: A, name: "Anna" } }] }) };
      },
      deletePost: () => {
        throw new ConnectError("not yours", Code.PermissionDenied);
      },
      getPost: () => {
        throw new ConnectError("none", Code.NotFound);
      },
      ticketSources: () => ({
        sources: [{ text: "https://old.example/browse/ABC-1", createdAtUnixMs: 1n }, { text: "https://new.example/browse/ABC-2 https://x.example/browse/XYZ-1", createdAtUnixMs: 9n }],
        forgotten: [{ project: "ABC", forgottenAtUnixMs: 5n }],
      }),
      boardStats: () => ({
        usedBytes: 2048n,
        channels: [
          { channelId: 2, posts: 2, bytes: 1024n, newestUnixMs: 20n, oldestUnixMs: 10n, postTimesUnixMs: [10n, 20n] },
          { channelId: 9, posts: 1, bytes: 1024n, newestUnixMs: 5n, oldestUnixMs: 5n, postTimesUnixMs: [5n], gone: true, lastParent: 8, lastName: "Old room", goneAtUnixMs: 50n },
        ],
        goneFloors: [{ channelId: 8, name: "Old floor" }],
      }),
    });
    service(BlobService, {
      putBlob: async (stream) => {
        const parts: Buffer[] = [];
        let size = 0n;
        for await (const m of stream) {
          if (m.part.case === "header") size = m.part.value.size;
          else if (m.part.case === "chunk") parts.push(Buffer.from(m.part.value));
        }
        const data = Buffer.concat(parts);
        expect(BigInt(data.length)).toBe(size);
        const hash = createHash("sha256").update(data).digest("hex");
        files.set(hash, data);
        return { hash, size };
      },
      getBlob: async function* (req) {
        const data = files.get(req.hash);
        if (!data) throw new ConnectError("none", Code.NotFound);
        yield { part: { case: "info" as const, value: { size: BigInt(data.length) } } };
        for (let i = 0; i < data.length; i += 1000) yield { part: { case: "chunk" as const, value: data.subarray(i, i + 1000) } };
      },
    });
    service(MaintenanceService, {
      getSettings: () => ({ settings: { retentionDays: 30, quotaMb: 100, maxFileMb: 5, graceDays: 2, notifyNewPosts: false, tubeMailMbit: 0 }, defaults: { retentionDays: 365, quotaMb: 2048, maxFileMb: 10, graceDays: 7, notifyNewPosts: true, tubeMailMbit: 16 } }),
    });
  });
  const caught: bigint[] = [];
  const board = new FoundationBoard({ transport, caughtUp: async (i) => void caught.push(i) });

  it("an upload goes into the BlobService; the post carries its type and image size; the file comes back", async () => {
    const data = Buffer.alloc(5000, 7);
    const file = await board.receive((async function* () { yield data.subarray(0, 2000); yield data.subarray(2000); })(), 10_000);
    if (file === "too-large") throw new Error("too large");
    const att = await board.adopt(anna, file, "image/png", { width: 3, height: 4 });
    expect(att).toEqual({ id: file.id, mime: "image/png", size: 5000, width: 3, height: 4 });
    const post = await board.create(anna, { channelId: 2, kind: "image", text: "", attachmentId: file.id, attachmentName: "a.png" });
    expect(created[0]!.attachment).toMatchObject({ blobHash: file.id, name: "a.png", mime: "image/png", size: 5000n, width: 3, height: 4 });
    expect(post).toMatchObject({ id: "p1", kind: "image", attachment: { id: file.id, name: "a.png", width: 3 } });
    expect(caught).toEqual([3n]); // waited for the snapshot of the command
    const back = await board.openFile(file.id);
    const parts: Buffer[] = [];
    for await (const c of back!) parts.push(c as Buffer);
    expect(Buffer.concat(parts)).toEqual(data);
    expect(await board.openFile("0".repeat(64))).toBeNull();
    expect(await board.receive((async function* () { yield Buffer.alloc(11); })(), 10)).toBe("too-large");
  });

  it("refusals: a changed version is a conflict, a foreign post forbidden, a missing one null", async () => {
    const edited = await board.update(anna, "p1", { text: "new" }, 5);
    expect(edited).toMatchObject({ text: "new", updatedAt: 6, updatedByName: "Anna", reactions: [{ kind: "agree", authorHash: A, authorName: "Anna" }] });
    await expect(board.update(anna, "p1", { text: "lost" }, 5)).rejects.toEqual(new BoardRefused("conflict"));
    await expect(board.delete(anna, "p1")).rejects.toEqual(new BoardRefused("forbidden"));
    expect(await board.get("nope")).toBeNull();
  });

  it("ticket links: the oldest wins, a forgotten project only from posts after it", async () => {
    expect(await board.ticketLinks()).toEqual({ ABC: "https://new.example/browse/", XYZ: "https://x.example/browse/" });
  });

  it("care view: rooms that are gone keep their place, a gone floor its name; settings map both ways", async () => {
    const places = { isBoardRoom: (id: number) => id === 2, isFloor: (id: number) => id === 1, channelName: (id: number) => (id === 2 ? "Office" : id === 1 ? "1F" : ""), floorOf: (id: number) => (id === 2 ? 1 : null) };
    const view = new CareView(await board.stats(), places);
    expect(view.postTimes(2)).toEqual([10, 20]);
    expect(view.orphanedRooms()).toEqual([{ channelId: 9, floorId: 8, name: "Old room", posts: 1, bytes: 1024, goneSince: 50 }]);
    expect([view.placeFloor(9), view.placeName(9), view.placeName(8)]).toEqual([8, "Old room", "Old floor"]);
    expect(await board.settings()).toEqual({ retentionDays: 30, quotaMB: 100, maxFileMB: 5, graceDays: 2, notifyNewPosts: false, tubeMailMbit: 0 });
    expect((await board.settingDefaults()).quotaMB).toBe(2048);
  });
});
