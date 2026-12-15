/**
 * The board (ADR-0011) with its care (ADR-0014) and the building settings (ADR-0016), kept by the foundation
 * (BoardService, BlobService, MaintenanceService; site office ADR-0038). `Board` is what routes, care, export and
 * maintenance use; `FoundationBoard` is it on the node's socket. The foundation checks who acts (in the room, author
 * or Write, Enter for a copy, Write on the root for care and settings); the routes check the same first, so the web
 * UI gets the same answers as before.
 *
 * Uploads still arrive here first: the bytes go into a temporary file while they are hashed and the type and image
 * size are read from the first bytes (media.ts), then into the foundation's BlobService. Type, size and image size are
 * kept here until the post that uses the file is pinned (an hour), because a file in the foundation is only bytes.
 */
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createReadStream, createWriteStream, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { Code, ConnectError, createClient, type Client, type Transport } from "@connectrpc/connect";
import { learnTicketLinks, type BuildingSettings, type PostKind, type ReactionKind, type TicketLinks } from "@ruumble/protocol";
import { BlobService } from "../gen/ruumble/foundation/v1/blob_pb.js";
import { BoardService, PostKind as FKind, type ChannelStats as FStats, type Post as FPost } from "../gen/ruumble/foundation/v1/board_pb.js";
import { MaintenanceService, type BuildingSettings as FSettings } from "../gen/ruumble/foundation/v1/maintenance_pb.js";

export interface StoredAttachment {
  id: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
}

export interface StoredReaction {
  kind: ReactionKind;
  authorHash: string;
  authorName: string;
}

export interface StoredPost {
  id: string;
  channelId: number;
  kind: PostKind;
  text: string;
  language?: string;
  attachment?: StoredAttachment & { name: string };
  authorHash: string;
  authorName: string;
  createdAt: number;
  updatedAt: number;
  updatedByName?: string;
  copiedFrom?: { roomName: string; authorName: string };
  /** oldest first */
  reactions: StoredReaction[];
}

export interface Pinned {
  postId: string;
  title: string;
  pinnedByName: string;
  pinnedAt: number;
}

/** the person acting and their connected session, which the foundation checks */
export interface BoardActor {
  certHash: string;
  session: number;
  name: string;
}

/** an upload in a temporary file, see `receive` */
export interface ReceivedFile {
  tmp: string;
  /** SHA-256, the attachment ID */
  id: string;
  size: number;
  head: Buffer;
}

/** per channel with posts, from the foundation */
export interface ChannelBoardStats {
  posts: number;
  bytes: number;
  newest: number;
  oldest: number;
  /** creation times, oldest first */
  times: number[];
  /** a channel removed while it had posts: where it was and when it went */
  gone?: { parent: number; name: string; at: number };
}

export interface BoardStats {
  channels: Map<number, ChannelBoardStats>;
  usedBytes: number;
  /** removed floors whose rooms left posts: their names */
  goneFloors: Map<number, string>;
}

/** why the foundation did not do it, as the REST error */
export class BoardRefused extends Error {
  readonly code: "not-found" | "forbidden" | "invalid" | "conflict";
  constructor(code: "not-found" | "forbidden" | "invalid" | "conflict") {
    super(code);
    this.code = code;
  }
}

export interface NewStoredPost {
  channelId: number;
  kind: PostKind;
  text: string;
  language?: string;
  attachmentId?: string;
  attachmentName?: string;
}

export interface Board {
  list(channelId: number): Promise<StoredPost[]>;
  get(id: string): Promise<StoredPost | null>;
  pinned(channelId: number): Promise<Pinned | null>;
  /** the links learned from every room's posts (the oldest wins; forgotten projects only from later posts) */
  ticketLinks(): Promise<TicketLinks>;
  stats(): Promise<BoardStats>;
  settings(): Promise<BuildingSettings>;
  settingDefaults(): Promise<BuildingSettings>;

  create(actor: BoardActor, input: NewStoredPost): Promise<StoredPost>;
  copy(actor: BoardActor, postId: string, target: number): Promise<StoredPost>;
  /** `version`: the post's updatedAt the edit was made on; BoardRefused("conflict") when it changed meanwhile */
  update(actor: BoardActor, id: string, change: { text: string; language?: string }, version: number): Promise<StoredPost>;
  delete(actor: BoardActor, id: string): Promise<void>;
  pin(actor: BoardActor, postId: string, title: string): Promise<Pinned | null>;
  unpin(actor: BoardActor): Promise<void>;
  react(actor: BoardActor, postId: string, kind: ReactionKind, on: boolean): Promise<StoredPost>;

  clearRoom(actor: BoardActor, channelId: number): Promise<number>;
  pruneRoom(actor: BoardActor, channelId: number, days: number): Promise<number>;
  moveRoom(actor: BoardActor, from: number, to: number): Promise<number>;
  removeRooms(actor: BoardActor, channelIds: number[]): Promise<number>;
  forgetTickets(actor: BoardActor, projects: string[]): Promise<void>;
  saveSettings(actor: BoardActor, settings: BuildingSettings): Promise<BuildingSettings>;

  /** stream an upload into a temporary file while it is hashed; more than `maxBytes` keeps nothing */
  receive(input: AsyncIterable<Uint8Array>, maxBytes: number): Promise<ReceivedFile | "too-large">;
  /** keep a received file with its type and image size; `actor`: who uploads it */
  adopt(actor: BoardActor, file: ReceivedFile, mime: string, dims?: { width: number; height: number }): Promise<StoredAttachment>;
  discard(file: ReceivedFile): void;
  /** an uploaded file not yet pinned, or one a post refers to */
  attachment(id: string): StoredAttachment | null;
  /** the file's bytes, or null when the foundation does not hold it */
  openFile(id: string): Promise<Readable | null>;
}

// ---------------------------------------------------------------- Upload into a temporary file

const HEAD_BYTES = 1024 * 1024;
const TOO_LARGE = Symbol("too-large");

/** shared by every Board: never holds the upload in memory */
export async function receiveFile(dir: string, input: AsyncIterable<Uint8Array>, maxBytes: number): Promise<ReceivedFile | "too-large"> {
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `${randomUUID()}.part`);
  const out = createWriteStream(tmp, { mode: 0o600 });
  const hash = createHash("sha256");
  const head: Buffer[] = [];
  let headBytes = 0;
  let size = 0;
  try {
    for await (const chunk of input) {
      size += chunk.length;
      if (size > maxBytes) throw TOO_LARGE;
      hash.update(chunk);
      if (headBytes < HEAD_BYTES) {
        head.push(Buffer.from(chunk));
        headBytes += chunk.length;
      }
      if (!out.write(chunk)) await once(out, "drain");
    }
    out.end();
    await finished(out);
  } catch (e) {
    // the stream opens its file asynchronously: remove it only once it is closed, or it may appear afterwards
    if (!out.closed) await new Promise((done) => out.destroy().once("close", done));
    rmSync(tmp, { force: true });
    if (e === TOO_LARGE) return "too-large";
    throw e;
  }
  return { tmp, id: hash.digest("hex"), size, head: Buffer.concat(head) };
}

// ---------------------------------------------------------------- Care: a view of the stats with the current rooms

/** what the care routes need to know of the building right now (hub) */
export interface Places {
  isBoardRoom(id: number): boolean;
  isFloor(id: number): boolean;
  channelName(id: number): string;
  floorOf(id: number): number | null;
}

/** board data of a channel that is no longer a room, with its last known place; `floorId` null: not known */
export interface OrphanedRoom {
  channelId: number;
  floorId: number | null;
  name: string;
  posts: number;
  bytes: number;
  goneSince: number | null;
}

/** the stats of one moment, with the questions care asks of them */
export class CareView {
  readonly stats: BoardStats;
  private readonly places: Places;

  constructor(stats: BoardStats, places: Places) {
    this.stats = stats;
    this.places = places;
  }

  postTimes(channelId: number): number[] {
    return this.stats.channels.get(channelId)?.times ?? [];
  }

  roomStats(channelId: number): { posts: number; bytes: number } {
    const st = this.stats.channels.get(channelId);
    return { posts: st?.posts ?? 0, bytes: st?.bytes ?? 0 };
  }

  channelsWithPosts(): number[] {
    return [...this.stats.channels.keys()].sort((a, b) => a - b);
  }

  /** last known floor of a room: current, else where it was when it went */
  placeFloor(channelId: number): number | null {
    return this.places.floorOf(channelId) ?? this.stats.channels.get(channelId)?.gone?.parent ?? null;
  }

  /** last known name of a floor or room */
  placeName(channelId: number): string {
    return this.places.channelName(channelId) || (this.stats.channels.get(channelId)?.gone?.name ?? this.stats.goneFloors.get(channelId) ?? "");
  }

  /** board data of channels that are no longer rooms (removed, or moved out of the floor plan) */
  orphanedRooms(): OrphanedRoom[] {
    const out: OrphanedRoom[] = [];
    for (const [id, st] of this.stats.channels) {
      if (this.places.isBoardRoom(id)) continue;
      const floor = st.gone ? st.gone.parent : this.places.floorOf(id);
      out.push({ channelId: id, floorId: floor ? floor : null, name: st.gone?.name ?? this.places.channelName(id), posts: st.posts, bytes: st.bytes, goneSince: st.gone?.at ?? null });
    }
    return out.sort((a, b) => (a.name === "" ? 1 : 0) - (b.name === "" ? 1 : 0) || a.name.localeCompare(b.name) || a.channelId - b.channelId);
  }
}

// ---------------------------------------------------------------- On the foundation

const KINDS: Record<PostKind, FKind> = { text: FKind.TEXT, code: FKind.CODE, image: FKind.IMAGE, file: FKind.FILE };
const KIND_OF: Record<number, PostKind> = { [FKind.TEXT]: "text", [FKind.CODE]: "code", [FKind.IMAGE]: "image", [FKind.FILE]: "file" };

export function postOf(p: FPost): StoredPost {
  const a = p.attachment;
  return {
    id: p.id,
    channelId: p.channelId,
    kind: KIND_OF[p.kind] ?? "text",
    text: p.text,
    ...(p.language ? { language: p.language } : {}),
    ...(a ? { attachment: { id: a.blobHash, name: a.name, mime: a.mime, size: Number(a.size), ...(a.width ? { width: a.width, height: a.height } : {}) } } : {}),
    authorHash: p.author?.certHash ?? "",
    authorName: p.author?.name ?? "",
    createdAt: Number(p.createdAtUnixMs),
    updatedAt: Number(p.updatedAtUnixMs),
    ...(p.updatedByName ? { updatedByName: p.updatedByName } : {}),
    ...(p.copiedFrom ? { copiedFrom: { roomName: p.copiedFrom.roomName, authorName: p.copiedFrom.authorName } } : {}),
    reactions: p.reactions.map((r) => ({ kind: r.kind as ReactionKind, authorHash: r.person?.certHash ?? "", authorName: r.person?.name ?? "" })),
  };
}

const settingsOf = (s: FSettings | undefined): BuildingSettings => ({
  retentionDays: s?.retentionDays ?? 365,
  quotaMB: s?.quotaMb ?? 2048,
  maxFileMB: s?.maxFileMb ?? 10,
  graceDays: s?.graceDays ?? 7,
  notifyNewPosts: s?.notifyNewPosts ?? true,
  tubeMailMbit: s?.tubeMailMbit ?? 16,
});

export interface FoundationBoardOptions {
  transport: Transport;
  /** resolves once a snapshot at or after this log position has arrived (FoundationLive.caughtUp) */
  caughtUp?: (index: bigint) => Promise<void>;
  /** where uploads wait while they are hashed; a directory of its own under the system's temporary directory */
  tmpDir?: string;
  now?: () => number;
}

/** how long the type of an uploaded file is kept for the post that will use it */
const PENDING_MS = 60 * 60_000;

export class FoundationBoard implements Board {
  private readonly board: Client<typeof BoardService>;
  private readonly blobs: Client<typeof BlobService>;
  private readonly maintenance: Client<typeof MaintenanceService>;
  private readonly o: FoundationBoardOptions;
  private readonly tmp: string;
  private readonly pending = new Map<string, StoredAttachment & { at: number }>();
  private links: TicketLinks | null = null;

  constructor(o: FoundationBoardOptions) {
    this.o = o;
    this.board = createClient(BoardService, o.transport);
    this.blobs = createClient(BlobService, o.transport);
    this.maintenance = createClient(MaintenanceService, o.transport);
    this.tmp = o.tmpDir ?? join(tmpdir(), `ruumble-uploads-${process.pid}`);
    rmSync(this.tmp, { recursive: true, force: true });
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  /** a board changed somewhere: the learned ticket links are worked out again on the next request */
  changed(): void {
    this.links = null;
  }

  /** runs a command, waits for the snapshot that holds it, and turns the foundation's refusals into BoardRefused */
  private async run<T extends { position?: { appliedIndex: bigint } }>(call: () => Promise<T>): Promise<T> {
    let res: T;
    try {
      res = await call();
    } catch (e) {
      if (e instanceof ConnectError) {
        if (e.code === Code.NotFound) throw new BoardRefused("not-found");
        if (e.code === Code.PermissionDenied) throw new BoardRefused("forbidden");
        if (e.code === Code.FailedPrecondition) throw new BoardRefused("conflict");
        if (e.code === Code.InvalidArgument) throw new BoardRefused("invalid");
      }
      throw e;
    }
    this.changed();
    if (res.position && this.o.caughtUp) await this.o.caughtUp(res.position.appliedIndex);
    return res;
  }

  private actor(a: BoardActor) {
    return { certHash: a.certHash, session: a.session };
  }

  async list(channelId: number): Promise<StoredPost[]> {
    return (await this.board.listPosts({ channelId })).posts.map(postOf);
  }

  async get(id: string): Promise<StoredPost | null> {
    try {
      const p = (await this.board.getPost({ id })).post;
      return p ? postOf(p) : null;
    } catch (e) {
      if (e instanceof ConnectError && e.code === Code.NotFound) return null;
      throw e;
    }
  }

  async pinned(channelId: number): Promise<Pinned | null> {
    const pin = (await this.board.listPosts({ channelId })).pin;
    return pin ? { postId: pin.postId, title: pin.title, pinnedByName: pin.pinnedByName, pinnedAt: Number(pin.pinnedAtUnixMs) } : null;
  }

  async ticketLinks(): Promise<TicketLinks> {
    if (this.links) return this.links;
    const { sources, forgotten } = await this.board.ticketSources({});
    const at = new Map(forgotten.map((f) => [f.project, Number(f.forgottenAtUnixMs)]));
    const links: TicketLinks = {};
    for (const s of sources) {
      for (const [project, base] of Object.entries(learnTicketLinks(s.text))) {
        if (!Object.hasOwn(links, project) && Number(s.createdAtUnixMs) > (at.get(project) ?? -Infinity)) links[project] = base;
      }
    }
    this.links = links;
    return links;
  }

  async stats(): Promise<BoardStats> {
    const res = await this.board.boardStats({});
    const channels = new Map<number, ChannelBoardStats>();
    for (const c of res.channels as FStats[]) {
      channels.set(c.channelId, {
        posts: c.posts,
        bytes: Number(c.bytes),
        newest: Number(c.newestUnixMs),
        oldest: Number(c.oldestUnixMs),
        times: c.postTimesUnixMs.map(Number),
        ...(c.gone ? { gone: { parent: c.lastParent, name: c.lastName, at: Number(c.goneAtUnixMs) } } : {}),
      });
    }
    return { channels, usedBytes: Number(res.usedBytes), goneFloors: new Map(res.goneFloors.map((f) => [f.channelId, f.name])) };
  }

  async settings(): Promise<BuildingSettings> {
    return settingsOf((await this.maintenance.getSettings({})).settings);
  }

  async settingDefaults(): Promise<BuildingSettings> {
    return settingsOf((await this.maintenance.getSettings({})).defaults);
  }

  async create(actor: BoardActor, input: NewStoredPost): Promise<StoredPost> {
    const att = input.attachmentId ? this.attachment(input.attachmentId) : null;
    const res = await this.run(() =>
      this.board.createPost({
        actor: this.actor(actor),
        channelId: input.channelId,
        kind: KINDS[input.kind],
        text: input.text,
        language: input.language ?? "",
        attachment: att ? { blobHash: att.id, name: input.attachmentName ?? "", mime: att.mime, size: BigInt(att.size), width: att.width ?? 0, height: att.height ?? 0 } : undefined,
      }),
    );
    return postOf(res.post!);
  }

  async copy(actor: BoardActor, postId: string, target: number): Promise<StoredPost> {
    return postOf((await this.run(() => this.board.copyPost({ actor: this.actor(actor), postId, targetChannelId: target }))).post!);
  }

  async update(actor: BoardActor, id: string, change: { text: string; language?: string }, version: number): Promise<StoredPost> {
    return postOf((await this.run(() => this.board.updatePost({ actor: this.actor(actor), id, text: change.text, language: change.language ?? "", version: BigInt(version) }))).post!);
  }

  async delete(actor: BoardActor, id: string): Promise<void> {
    await this.run(() => this.board.deletePost({ actor: this.actor(actor), id }));
  }

  async pin(actor: BoardActor, postId: string, title: string): Promise<Pinned | null> {
    const pin = (await this.run(() => this.board.pinPost({ actor: this.actor(actor), postId, title }))).pin;
    return pin ? { postId: pin.postId, title: pin.title, pinnedByName: pin.pinnedByName, pinnedAt: Number(pin.pinnedAtUnixMs) } : null;
  }

  async unpin(actor: BoardActor): Promise<void> {
    await this.run(() => this.board.unpinPost({ actor: this.actor(actor) }));
  }

  async react(actor: BoardActor, postId: string, kind: ReactionKind, on: boolean): Promise<StoredPost> {
    return postOf((await this.run(() => this.board.react({ actor: this.actor(actor), postId, kind, on }))).post!);
  }

  async clearRoom(actor: BoardActor, channelId: number): Promise<number> {
    return (await this.run(() => this.board.clearRoom({ actor: this.actor(actor), channelId }))).posts;
  }

  async pruneRoom(actor: BoardActor, channelId: number, days: number): Promise<number> {
    return (await this.run(() => this.board.pruneRoom({ actor: this.actor(actor), channelId, days }))).posts;
  }

  async moveRoom(actor: BoardActor, from: number, to: number): Promise<number> {
    return (await this.run(() => this.board.moveRoom({ actor: this.actor(actor), fromChannelId: from, toChannelId: to }))).posts;
  }

  async removeRooms(actor: BoardActor, channelIds: number[]): Promise<number> {
    if (!channelIds.length) return 0;
    return (await this.run(() => this.board.removeRooms({ actor: this.actor(actor), channelIds }))).posts;
  }

  async forgetTickets(actor: BoardActor, projects: string[]): Promise<void> {
    await this.run(() => this.board.forgetTickets({ actor: this.actor(actor), projects }));
  }

  async saveSettings(actor: BoardActor, settings: BuildingSettings): Promise<BuildingSettings> {
    const s = settings;
    const res = await this.run(() =>
      this.maintenance.setSettings({
        actor: this.actor(actor),
        settings: { retentionDays: s.retentionDays, quotaMb: s.quotaMB, maxFileMb: s.maxFileMB, graceDays: s.graceDays, notifyNewPosts: s.notifyNewPosts, tubeMailMbit: s.tubeMailMbit },
      }),
    );
    return settingsOf(res.settings);
  }

  receive(input: AsyncIterable<Uint8Array>, maxBytes: number): Promise<ReceivedFile | "too-large"> {
    return receiveFile(this.tmp, input, maxBytes);
  }

  async adopt(actor: BoardActor, file: ReceivedFile, mime: string, dims?: { width: number; height: number }): Promise<StoredAttachment> {
    try {
      const parts = async function* (path: string, size: number) {
        yield { part: { case: "header" as const, value: { actor: { certHash: actor.certHash, session: actor.session }, size: BigInt(size) } } };
        for await (const chunk of createReadStream(path, { highWaterMark: 64 * 1024 })) yield { part: { case: "chunk" as const, value: chunk as Uint8Array } };
      };
      const res = await this.blobs.putBlob(parts(file.tmp, file.size));
      if (res.hash !== file.id) throw new Error("the foundation stored a different file");
    } finally {
      rmSync(file.tmp, { force: true });
    }
    const att: StoredAttachment = { id: file.id, mime, size: file.size, ...(dims ? { width: dims.width, height: dims.height } : {}) };
    const now = this.now();
    for (const [id, p] of this.pending) if (now - p.at > PENDING_MS) this.pending.delete(id);
    this.pending.set(file.id, { ...att, at: now });
    return att;
  }

  discard(file: ReceivedFile): void {
    rmSync(file.tmp, { force: true });
  }

  attachment(id: string): StoredAttachment | null {
    const p = this.pending.get(id);
    if (!p) return null;
    const { at: _at, ...att } = p;
    return att;
  }

  async openFile(id: string): Promise<Readable | null> {
    const abort = new AbortController();
    const stream = this.blobs.getBlob({ hash: id }, { signal: abort.signal });
    const it = stream[Symbol.asyncIterator]();
    try {
      const first = await it.next();
      if (first.done || first.value.part.case !== "info") return null;
    } catch (e) {
      if (e instanceof ConnectError && e.code === Code.NotFound) return null;
      throw e;
    }
    return Readable.from(
      (async function* () {
        for (let r = await it.next(); !r.done; r = await it.next()) if (r.value.part.case === "chunk") yield Buffer.from(r.value.part.value);
      })(),
    );
  }
}
