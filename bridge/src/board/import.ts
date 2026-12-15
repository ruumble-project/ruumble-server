/**
 * Takes the service's former board over into the foundation, once (site office ADR-0038): `board.sqlite` with its
 * files in `board/` (ADR-0011), the places of removed rooms and forgotten ticket projects (ADR-0014) and the building
 * settings (ADR-0016). Every file goes into the BlobService first, then everything in one ImportBoard. Done, or the
 * foundation has posts already, the database and the folder are renamed to `*.imported`: nothing is deleted, and an
 * operator can go back to them. Anything else leaves them for the next start.
 */
import { createReadStream, existsSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createClient, type Transport } from "@connectrpc/connect";
import Database from "better-sqlite3";
import { BlobService } from "../gen/ruumble/foundation/v1/blob_pb.js";
import { BoardService, ChannelStatsSchema, PinSchema, PostKind, PostSchema, type Pin, type Post } from "../gen/ruumble/foundation/v1/board_pb.js";
import { BuildingSettingsSchema } from "../gen/ruumble/foundation/v1/maintenance_pb.js";

const KINDS: Record<string, PostKind> = { text: PostKind.TEXT, code: PostKind.CODE, image: PostKind.IMAGE, file: PostKind.FILE };
const SETTINGS: Record<string, string> = { retentionDays: "retentionDays", quotaMB: "quotaMb", maxFileMB: "maxFileMb", graceDays: "graceDays", notifyNewPosts: "notifyNewPosts", tubeMailMbit: "tubeMailMbit" };

export interface BoardImportResult {
  posts: number;
  files: number;
  /** files the database names that were not on disk */
  missing: number;
}

interface PostRow {
  id: string; channel_id: number; kind: string; text: string; language: string | null;
  attachment_id: string | null; attachment_name: string | null; mime: string | null; size: number | null; width: number | null; height: number | null;
  author_hash: string; author_name: string; created_at: number; updated_at: number; updated_by_name: string | null;
  copied_from_room: string | null; copied_from_author: string | null;
}

/** null: nothing to take over */
export async function importBoardFiles(dataDir: string, transport: Transport): Promise<BoardImportResult | null> {
  const file = join(dataDir, "board.sqlite");
  if (!existsSync(file)) return null;
  const db = new Database(file);
  let result: BoardImportResult;
  try {
    db.pragma("wal_checkpoint(TRUNCATE)");
    const has = (table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
    const columns = new Set((db.prepare("PRAGMA table_info(posts)").all() as { name: string }[]).map((c) => c.name));
    const copied = columns.has("copied_from_room");
    const rows = db
      .prepare(`SELECT p.*, a.mime, a.size, a.width, a.height${copied ? "" : ", NULL AS copied_from_room, NULL AS copied_from_author"}
                FROM posts p LEFT JOIN attachments a ON a.id = p.attachment_id ORDER BY p.created_at, p.rowid`)
      .all() as PostRow[];
    const reactions = new Map<string, { kind: string; person: { certHash: string; name: string } }[]>();
    if (has("reactions")) {
      for (const r of db.prepare("SELECT post_id, kind, author_hash, author_name FROM reactions ORDER BY created_at, rowid").all() as { post_id: string; kind: string; author_hash: string; author_name: string }[]) {
        reactions.set(r.post_id, [...(reactions.get(r.post_id) ?? []), { kind: r.kind, person: { certHash: r.author_hash, name: r.author_name } }]);
      }
    }

    // the files first: the foundation keeps a post's file by its hash
    const blobs = createClient(BlobService, transport);
    let files = 0, missing = 0;
    for (const id of new Set(rows.flatMap((r) => (r.attachment_id ? [r.attachment_id] : [])))) {
      const path = /^[0-9a-f]{64}$/.test(id) ? join(dataDir, "board", id.slice(0, 2), id) : "";
      if (!path || !existsSync(path)) {
        missing++;
        continue;
      }
      const size = statSync(path).size;
      const parts = async function* () {
        // the service uploads for the building: any well-formed actor will do for the import
        yield { part: { case: "header" as const, value: { actor: { certHash: "0".repeat(40), session: 0 }, size: BigInt(size) } } };
        for await (const chunk of createReadStream(path, { highWaterMark: 64 * 1024 })) yield { part: { case: "chunk" as const, value: chunk as Uint8Array } };
      };
      const res = await blobs.putBlob(parts());
      if (res.hash !== id) throw new Error(`file ${id} came back as ${res.hash}`);
      files++;
    }

    const posts: Post[] = rows.map((r) =>
      create(PostSchema, {
        id: r.id, channelId: r.channel_id, kind: KINDS[r.kind] ?? PostKind.TEXT, text: r.text, language: r.language ?? "",
        attachment: r.attachment_id ? { blobHash: r.attachment_id, name: r.attachment_name ?? "", mime: r.mime ?? "application/octet-stream", size: BigInt(r.size ?? 0), width: r.width ?? 0, height: r.height ?? 0 } : undefined,
        author: { certHash: r.author_hash, name: r.author_name },
        createdAtUnixMs: BigInt(r.created_at), updatedAtUnixMs: BigInt(r.updated_at), updatedByName: r.updated_by_name ?? "",
        copiedFrom: r.copied_from_room !== null ? { roomName: r.copied_from_room, authorName: r.copied_from_author ?? "" } : undefined,
        reactions: reactions.get(r.id) ?? [],
      }),
    );
    const pins: Pin[] = [];
    const pinsChannelIds: number[] = [];
    if (has("pins")) {
      for (const p of db.prepare("SELECT channel_id, post_id, title, pinned_by_name, pinned_at FROM pins").all() as { channel_id: number; post_id: string; title: string; pinned_by_name: string; pinned_at: number }[]) {
        pins.push(create(PinSchema, { postId: p.post_id, title: p.title, pinnedByName: p.pinned_by_name, pinnedAtUnixMs: BigInt(p.pinned_at) }));
        pinsChannelIds.push(p.channel_id);
      }
    }
    const gone = has("channels")
      ? (db.prepare("SELECT r.channel_id AS id, c.parent_id AS parent, c.name, r.removed_at AS at FROM removed_channels r LEFT JOIN channels c ON c.channel_id = r.channel_id").all() as { id: number; parent: number | null; name: string | null; at: number }[])
          .map((g) => create(ChannelStatsSchema, { channelId: g.id, gone: true, lastParent: g.parent ?? 0, lastName: g.name ?? "", goneAtUnixMs: BigInt(g.at) }))
      : [];
    const forgotten = has("forgotten_tickets")
      ? (db.prepare("SELECT project, forgotten_at FROM forgotten_tickets").all() as { project: string; forgotten_at: number }[]).map((f) => ({ project: f.project, forgottenAtUnixMs: BigInt(f.forgotten_at) }))
      : [];
    let settings;
    if (has("settings")) {
      const overrides = db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
      if (overrides.length) {
        const s: Record<string, number | boolean> = { retentionDays: 365, quotaMb: 2048, maxFileMb: 10, graceDays: 7, notifyNewPosts: true, tubeMailMbit: 16 };
        for (const { key, value } of overrides) if (SETTINGS[key]) s[SETTINGS[key]!] = JSON.parse(value) as number | boolean;
        settings = create(BuildingSettingsSchema, s);
      }
    }

    let imported = 0;
    try {
      imported = (await createClient(BoardService, transport).importBoard({ posts, pins, pinsChannelIds, gone, forgotten, settings })).posts;
    } catch (e) {
      if (!(e instanceof ConnectError && e.code === Code.FailedPrecondition)) throw e;
    }
    result = { posts: imported, files, missing };
  } finally {
    db.close();
  }
  for (const name of ["board.sqlite", "board.sqlite-wal", "board.sqlite-shm", "board"]) {
    const path = join(dataDir, name);
    if (existsSync(path)) renameSync(path, `${path}.imported`);
  }
  return result;
}
