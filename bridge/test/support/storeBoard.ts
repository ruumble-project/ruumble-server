/**
 * `Board` over the service's former SQLite storage, for the route tests: the reference the foundation's BoardService
 * took over (site office ADR-0038). It does not check who acts (the routes do, and the foundation's own tests cover its
 * checks); it reports what happened through the same handler as the foundation's events (board/events.ts).
 */
import { createReadStream, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import type { BuildingSettings, ReactionKind, TicketLinks } from "@ruumble/protocol";
import { BoardRefused, receiveFile, type Board, type BoardActor, type BoardStats, type ChannelBoardStats, type NewStoredPost, type Pinned, type ReceivedFile, type StoredAttachment, type StoredPost } from "../../src/board/board.ts";
import { boardEventHandler } from "../../src/board/events.ts";
import type { Hub } from "../../src/hub.ts";
import { BoardEventSchema, BoardEvent_Kind, PostKind as FKind, type BoardEvent } from "../../src/gen/ruumble/foundation/v1/board_pb.js";
import type { BoardStore } from "./boardStore.ts";

const KINDS = { text: FKind.TEXT, code: FKind.CODE, image: FKind.IMAGE, file: FKind.FILE } as const;
const DAY = 24 * 60 * 60 * 1000;

export class StoreBoard implements Board {
  readonly store: BoardStore;
  /** ids of new posts the people present were told about (a post or a copy) */
  readonly posted: string[] = [];
  private readonly events: (e: BoardEvent) => Promise<void>;
  private readonly hub: Pick<Hub, "whoIs" | "channelName">;
  private readonly now: () => number;

  constructor(store: BoardStore, hub: Pick<Hub, "boardChanged" | "pluginsIn" | "channelName" | "whoIs">, now: () => number = Date.now) {
    this.store = store;
    this.hub = hub;
    this.now = now;
    this.events = boardEventHandler(hub, this);
  }

  changed(): void {}

  private async emit(kind: BoardEvent_Kind, channelId: number, by: BoardActor, extra: { postId?: string; postKind?: FKind; copiedFromRoom?: string; days?: number; posts?: number; fromRoom?: string } = {}): Promise<void> {
    await this.events(create(BoardEventSchema, { kind, channelId, by: { certHash: by.certHash, name: by.name }, ...extra }));
  }

  async list(channelId: number) { return this.store.list(channelId); }
  async get(id: string) { return this.store.get(id); }
  async pinned(channelId: number) { return this.store.pinned(channelId); }
  async ticketLinks(): Promise<TicketLinks> { return this.store.ticketLinks(); }
  async settings(): Promise<BuildingSettings> { return this.store.settings; }
  async settingDefaults(): Promise<BuildingSettings> { return this.store.settingDefaults; }

  async stats(): Promise<BoardStats> {
    const channels = new Map<number, ChannelBoardStats>();
    const orphans = new Map(this.store.orphanedRooms().map((r) => [r.channelId, r]));
    for (const [id, st] of this.store.channelStats()) {
      const o = orphans.get(id);
      channels.set(id, { ...st, times: this.store.postTimes(id), ...(o && o.goneSince !== null ? { gone: { parent: o.floorId ?? 0, name: o.name, at: o.goneSince } } : {}) });
    }
    const goneFloors = new Map<number, string>();
    for (const o of orphans.values()) if (o.floorId !== null && !channels.has(o.floorId)) goneFloors.set(o.floorId, this.store.placeName(o.floorId));
    return { channels, usedBytes: this.store.usedBytes(), goneFloors };
  }

  async create(actor: BoardActor, input: NewStoredPost): Promise<StoredPost> {
    const post = this.store.create({ ...input, authorHash: actor.certHash, authorName: actor.name });
    this.posted.push(post.id);
    await this.emit(BoardEvent_Kind.POSTED, post.channelId, actor, { postId: post.id, postKind: KINDS[post.kind] });
    return post;
  }

  async copy(actor: BoardActor, postId: string, target: number): Promise<StoredPost> {
    const src = this.store.get(postId);
    if (!src) throw new BoardRefused("not-found");
    // as the foundation: the room's name in the channel tree
    const roomName = this.hub.channelName(src.channelId);
    const copy = this.store.create({
      channelId: target, kind: src.kind, text: src.text,
      ...(src.language ? { language: src.language } : {}),
      ...(src.attachment ? { attachmentId: src.attachment.id, attachmentName: src.attachment.name } : {}),
      authorHash: actor.certHash, authorName: actor.name,
      copiedFrom: { roomName, authorName: src.copiedFrom?.authorName ?? src.authorName },
    });
    this.posted.push(copy.id);
    await this.emit(BoardEvent_Kind.POSTED, target, actor, { postId: copy.id, postKind: KINDS[copy.kind], copiedFromRoom: roomName });
    return copy;
  }

  async update(actor: BoardActor, id: string, change: { text: string; language?: string }, version: number): Promise<StoredPost> {
    const post = this.store.get(id);
    if (!post) throw new BoardRefused("not-found");
    if (post.updatedAt !== version) throw new BoardRefused("conflict");
    const updated = this.store.update(id, change, actor.name)!;
    await this.emit(BoardEvent_Kind.CHANGED, updated.channelId, actor);
    return updated;
  }

  async delete(actor: BoardActor, id: string): Promise<void> {
    const post = this.store.get(id);
    if (!post) throw new BoardRefused("not-found");
    this.store.delete(id);
    await this.emit(BoardEvent_Kind.CHANGED, post.channelId, actor);
  }

  async pin(actor: BoardActor, postId: string, title: string): Promise<Pinned | null> {
    const post = this.store.get(postId);
    if (!post || !this.store.pin(post.channelId, postId, title, actor.name)) throw new BoardRefused("not-found");
    await this.emit(BoardEvent_Kind.CHANGED, post.channelId, actor);
    return this.store.pinned(post.channelId);
  }

  async unpin(actor: BoardActor): Promise<void> {
    // as the foundation: the room the actor's session is in
    const room = this.hub.whoIs(actor.certHash)?.channelId;
    if (room === undefined) throw new BoardRefused("forbidden");
    this.store.unpin(room);
    await this.emit(BoardEvent_Kind.CHANGED, room, actor);
  }

  async react(actor: BoardActor, postId: string, kind: ReactionKind, on: boolean): Promise<StoredPost> {
    if (!this.store.react(postId, kind, on, { hash: actor.certHash, name: actor.name })) throw new BoardRefused("not-found");
    const post = this.store.get(postId)!;
    await this.emit(BoardEvent_Kind.CHANGED, post.channelId, actor);
    return post;
  }

  async clearRoom(actor: BoardActor, channelId: number): Promise<number> {
    const n = this.store.clearRoom(channelId);
    if (n) await this.emit(BoardEvent_Kind.CLEARED, channelId, actor);
    return n;
  }

  async pruneRoom(actor: BoardActor, channelId: number, days: number): Promise<number> {
    const n = this.store.pruneRoom(channelId, this.now() - days * DAY);
    if (n) await this.emit(BoardEvent_Kind.PRUNED, channelId, actor, { days });
    return n;
  }

  async moveRoom(actor: BoardActor, from: number, to: number): Promise<number> {
    const fromRoom = this.store.placeName(from);
    const n = this.store.moveRoom(from, to);
    await this.emit(BoardEvent_Kind.CHANGED, from, actor);
    await this.emit(BoardEvent_Kind.MOVED, to, actor, { posts: n, fromRoom });
    return n;
  }

  async removeRooms(_actor: BoardActor, channelIds: number[]): Promise<number> {
    return this.store.removeRooms(channelIds);
  }

  async forgetTickets(_actor: BoardActor, projects: string[]): Promise<void> {
    this.store.forgetTickets(projects);
  }

  async saveSettings(_actor: BoardActor, settings: BuildingSettings): Promise<BuildingSettings> {
    return this.store.saveSettings(settings);
  }

  receive(input: AsyncIterable<Uint8Array>, maxBytes: number): Promise<ReceivedFile | "too-large"> {
    return receiveFile(join(tmpdir(), "ruumble-test-uploads"), input, maxBytes);
  }

  async adopt(_actor: BoardActor, file: ReceivedFile, mime: string, dims?: { width: number; height: number }): Promise<StoredAttachment> {
    return this.store.adopt(file, mime, dims);
  }

  discard(file: ReceivedFile): void {
    this.store.discard(file);
  }

  attachment(id: string): StoredAttachment | null {
    return this.store.attachment(id);
  }

  async openFile(id: string) {
    const path = this.store.filePath(id);
    return existsSync(path) ? createReadStream(path) : null;
  }
}
