/**
 * Care of the stored data (ADR-0014): the plant in every room, at the end of the corridor and at the entrance.
 * Only for building admins: paired users with Mumble's Write permission on the root channel, for every plant alike
 * (Write on a room or floor alone is not enough). Unlike the board itself, care works from anywhere in the building.
 * It shows counts and sizes, not the content of posts; the export is the exception.
 *
 *   GET    /api/care/rooms/:id           what the room's board holds, how many posts are older than each choice
 *   DELETE /api/care/rooms/:id/posts     clear the board (all posts with reactions, pin and attachments)
 *   POST   /api/care/rooms/:id/prune     { days } delete the posts older than that
 *   GET    /api/care/rooms/:id/export    the whole board as a ZIP (board.md and files/), the one place care reads content
 *   GET    /api/care/floors/:id          the floor's rooms, rooms that were here and are gone, boards that can be moved here
 *   POST   /api/care/floors/:id/cleanup  { rooms } remove gone rooms with all their data
 *   POST   /api/care/floors/:id/transfer { from, to } move the board of any room to a room on this floor
 *   GET    /api/care/building            storage use, the floors, floors that are gone, all learned ticket links
 *   POST   /api/care/building/cleanup    { floors } remove them with all their data (null: rooms of an unknown floor)
 *   POST   /api/care/building/tickets/forget  { projects } forget their learned links (they are building-wide)
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { BuildingCleanup, FloorCleanup, FloorTransfer, PRUNE_DAYS, RoomPrune, TicketsForget, type BuildingCare, type CareDone, type FloorCare, type FloorSummary, type OrphanedFloor, type RoomCare, type TicketLinks, type TransferSource } from "@ruumble/protocol";
import { fail, RateLimiter, type Gate } from "../access.ts";
import type { Hub, Viewer } from "../hub.ts";
import { exportBoard } from "./export.ts";
import { CareView, type Board, type BoardActor, type OrphanedRoom } from "./board.ts";

const DAY = 24 * 60 * 60 * 1000;

export interface CareRouteOptions {
  board: Board;
  hub: Hub;
  /** who is asking and their Write permission (access.ts) */
  gate: Gate;
  now?: () => number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
  /** care actions per user and minute */
  actionsPerMinute?: number;
  /** requests on a room's task board (#29) */
  tasksOf?: (channelId: number) => number;
}

/** floors that are gone, from the rooms that are gone: grouped by their last known floor */
export function orphanedFloors(rooms: OrphanedRoom[], isFloor: (id: number) => boolean, floorName: (id: number) => string): OrphanedFloor[] {
  const groups = new Map<number | null, OrphanedRoom[]>();
  for (const r of rooms) {
    if (r.floorId !== null && isFloor(r.floorId)) continue; // the floor is still there: floor care
    groups.set(r.floorId, [...(groups.get(r.floorId) ?? []), r]);
  }
  return [...groups].map(([id, list]) => {
    const gone = list.flatMap((r) => (r.goneSince === null ? [] : [r.goneSince]));
    return {
      channelId: id,
      name: id === null ? "" : floorName(id),
      rooms: list.length,
      posts: list.reduce((n, r) => n + r.posts, 0),
      bytes: list.reduce((n, r) => n + r.bytes, 0),
      goneSince: gone.length ? Math.min(...gone) : null,
    };
  });
}

export async function careRoutes(app: FastifyInstance, o: CareRouteOptions): Promise<void> {
  const actions = new RateLimiter(o.actionsPerMinute ?? 20);
  const rateLimited = (certHash: string) => actions.over(certHash);

  /** paired, Mumble connected, building admin (Write on the root channel); `exists` checks that it is a room/floor */
  async function caretaker(req: FastifyRequest, exists: boolean): Promise<{ viewer: Viewer } | { error: "not-paired" | "not-found" | "forbidden" }> {
    const viewer = o.gate.viewer(req);
    if (!viewer) return { error: "not-paired" };
    if (!exists) return { error: "not-found" };
    if (!(await o.gate.mayWrite(viewer, 0))) return { error: "forbidden" };
    return { viewer };
  }

  const channelParam = (raw: string) => (/^\d{1,9}$/.test(raw) ? Number(raw) : -1);
  const now = o.now ?? Date.now;
  const actor = (v: Viewer): BoardActor => ({ certHash: v.certHash, session: v.session, name: v.name });
  /** the board's stats at this moment, with the building as it is now */
  const view = async () => new CareView(await o.board.stats(), o.hub);

  /** name of a room or floor: current, else last known */
  const nameOf = (v: CareView, id: number) => o.hub.channelName(id) || v.placeName(id);

  /** the floor a room belongs to: current, else last known, else the root channel */
  const floorFor = (v: CareView, id: number) => o.hub.floorOf(id) ?? v.placeFloor(id) ?? 0;

  // ---------------------------------------------------------------- Room

  app.get<{ Params: { id: string } }>("/api/care/rooms/:id", async (req, reply) => {
    const id = channelParam(req.params.id);
    const r = await caretaker(req, o.hub.isBoardRoom(id));
    if ("error" in r) return fail(reply, r.error);
    const v = await view();
    const times = v.postTimes(id);
    const t = now();
    const room: RoomCare = {
      channelId: id, name: o.hub.channelName(id), ...v.roomStats(id),
      newest: times.at(-1) ?? null, oldest: times[0] ?? null,
      retentionDays: (await o.board.settings()).retentionDays,
      olderThan: PRUNE_DAYS.map((days) => ({ days, posts: times.filter((c) => c < t - days * DAY).length })),
      ...(o.tasksOf ? { tasks: o.tasksOf(id) } : {}),
    };
    return room;
  });

  app.post<{ Params: { id: string } }>("/api/care/rooms/:id/prune", async (req, reply) => {
    const id = channelParam(req.params.id);
    const r = await caretaker(req, o.hub.isBoardRoom(id));
    if ("error" in r) return fail(reply, r.error);
    const body = RoomPrune.safeParse(req.body);
    if (!body.success) return fail(reply, "invalid");
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
    const { days } = body.data;
    const posts = await o.board.pruneRoom(actor(r.viewer), id, days);
    o.log?.("Old posts removed", { channel: id, days, posts, by: r.viewer.name });
    const done: CareDone = { posts };
    return done;
  });

  app.get<{ Params: { id: string } }>("/api/care/rooms/:id/export", async (req, reply) => {
    const id = channelParam(req.params.id);
    const r = await caretaker(req, o.hub.isBoardRoom(id));
    if ("error" in r) return fail(reply, r.error);
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
    const name = o.hub.channelName(id);
    const archive = await exportBoard(o.board, id, name, now());
    o.log?.("Board exported", { channel: id, posts: archive.posts, files: archive.files, missing: archive.missing, by: r.viewer.name });
    archive.stream.on("error", (e) => o.log?.("Board export aborted", { channel: id, error: String(e) }));
    const file = `board-${name.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "") || id}-${new Date(now()).toISOString().slice(0, 10)}.zip`;
    return reply
      .header("Content-Type", "application/zip")
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file)}`)
      .header("Cache-Control", "no-store")
      .send(archive.stream);
  });

  app.delete<{ Params: { id: string } }>("/api/care/rooms/:id/posts", async (req, reply) => {
    const id = channelParam(req.params.id);
    const r = await caretaker(req, o.hub.isBoardRoom(id));
    if ("error" in r) return fail(reply, r.error);
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
    const posts = await o.board.clearRoom(actor(r.viewer), id);
    o.log?.("Board cleared", { channel: id, posts, by: r.viewer.name });
    const done: CareDone = { posts };
    return done;
  });

  // ---------------------------------------------------------------- Floor

  const floorOrphans = (v: CareView, floorId: number) => v.orphanedRooms().filter((r) => r.floorId === floorId);

  app.get<{ Params: { id: string } }>("/api/care/floors/:id", async (req, reply) => {
    const id = channelParam(req.params.id);
    const r = await caretaker(req, o.hub.isFloor(id));
    if ("error" in r) return fail(reply, r.error);
    const v = await view();
    const stats = v.stats.channels;
    const rooms = o.hub.floorPlan().find((f) => f.id === id)?.rooms ?? [];
    const floor: FloorCare = {
      channelId: id,
      name: o.hub.channelName(id),
      graceDays: (await o.board.settings()).graceDays,
      rooms: rooms.map((room) => {
        const st = stats.get(room.id);
        return { channelId: room.id, name: room.name, posts: st?.posts ?? 0, bytes: st?.bytes ?? 0, newest: st?.newest ?? null };
      }),
      orphans: floorOrphans(v, id).map(({ channelId, name, posts, bytes, goneSince }) => ({ channelId, name, posts, bytes, goneSince })),
      sources: transferSources(v),
    };
    return floor;
  });

  /** every room in the database with posts (the building admin may tend them all) */
  function transferSources(v: CareView): TransferSource[] {
    const list: TransferSource[] = [];
    for (const [id, st] of v.stats.channels) {
      const floor = floorFor(v, id);
      list.push({ channelId: id, name: nameOf(v, id) || `#${id}`, floorName: floor === 0 ? "" : nameOf(v, floor), posts: st.posts, gone: !o.hub.isBoardRoom(id) });
    }
    return list.sort((a, b) => a.floorName.localeCompare(b.floorName, "de") || a.name.localeCompare(b.name, "de"));
  }

  // move a board (e.g. a room recreated in Mumble with a new ID) from any room to a room on this floor
  app.post<{ Params: { id: string } }>("/api/care/floors/:id/transfer", async (req, reply) => {
    const id = channelParam(req.params.id);
    const r = await caretaker(req, o.hub.isFloor(id));
    if ("error" in r) return fail(reply, r.error);
    const body = FloorTransfer.safeParse(req.body);
    if (!body.success) return fail(reply, "invalid");
    const { from, to } = body.data;
    if (o.hub.floorOf(to) !== id || from === to) return fail(reply, "invalid");
    const v = await view();
    if (!v.stats.channels.has(from)) return fail(reply, "not-found");
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
    const posts = await o.board.moveRoom(actor(r.viewer), from, to);
    o.log?.("Board moved", { from, to, posts, by: r.viewer.name });
    const done: CareDone = { posts };
    return done;
  });

  app.post<{ Params: { id: string } }>("/api/care/floors/:id/cleanup", async (req, reply) => {
    const id = channelParam(req.params.id);
    const r = await caretaker(req, o.hub.isFloor(id));
    if ("error" in r) return fail(reply, r.error);
    const body = FloorCleanup.safeParse(req.body);
    if (!body.success) return fail(reply, "invalid");
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
    // only rooms that are still gone and were on this floor: a room that came back keeps its board
    const wanted = new Set(body.data.rooms);
    const rooms = floorOrphans(await view(), id).filter((x) => wanted.has(x.channelId)).map((x) => x.channelId);
    const posts = await o.board.removeRooms(actor(r.viewer), rooms);
    o.log?.("Rooms removed from storage", { floor: id, rooms, posts, by: r.viewer.name });
    const done: CareDone = { posts };
    return done;
  });

  // ---------------------------------------------------------------- Building

  const buildingOrphans = (v: CareView) => orphanedFloors(v.orphanedRooms(), (id) => o.hub.isFloor(id), (id) => v.placeName(id));

  app.get("/api/care/building", async (req, reply) => {
    const r = await caretaker(req, true);
    if ("error" in r) return fail(reply, r.error);
    const learned = await o.board.ticketLinks();
    const tickets: TicketLinks = {};
    for (const p of Object.keys(learned).sort()) tickets[p] = learned[p]!;
    const v = await view();
    const stats = v.stats.channels;
    const settings = await o.board.settings();
    const floors: FloorSummary[] = o.hub.floorPlan().map((f) => {
      const used = f.rooms.flatMap((room) => (stats.has(room.id) ? [stats.get(room.id)!] : []));
      return { channelId: f.id, name: f.name, rooms: used.length, posts: used.reduce((n, x) => n + x.posts, 0), bytes: used.reduce((n, x) => n + x.bytes, 0) };
    });
    const building: BuildingCare = {
      storage: { usedBytes: v.stats.usedBytes, quotaBytes: settings.quotaMB * 1024 * 1024, retentionDays: settings.retentionDays, graceDays: settings.graceDays },
      floors,
      orphans: buildingOrphans(v),
      tickets,
    };
    return building;
  });

  app.post("/api/care/building/cleanup", async (req, reply) => {
    const r = await caretaker(req, true);
    if ("error" in r) return fail(reply, r.error);
    const body = BuildingCleanup.safeParse(req.body);
    if (!body.success) return fail(reply, "invalid");
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
    const floors = new Set(body.data.floors);
    const rooms = (await view()).orphanedRooms().filter((x) => floors.has(x.floorId) && (x.floorId === null || !o.hub.isFloor(x.floorId))).map((x) => x.channelId);
    const posts = await o.board.removeRooms(actor(r.viewer), rooms);
    o.log?.("Floors removed from storage", { floors: [...floors], rooms: rooms.length, posts, by: r.viewer.name });
    const done: CareDone = { posts };
    return done;
  });

  app.post("/api/care/building/tickets/forget", async (req, reply) => {
    const r = await caretaker(req, true);
    if ("error" in r) return fail(reply, r.error);
    const body = TicketsForget.safeParse(req.body);
    if (!body.success) return fail(reply, "invalid");
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
    const learned = await o.board.ticketLinks();
    const projects = body.data.projects.filter((p) => Object.hasOwn(learned, p));
    if (projects.length) {
      await o.board.forgetTickets(actor(r.viewer), projects);
      o.log?.("Ticket links forgotten", { projects, by: r.viewer.name });
      // learned links count in every room naming the project: open boards reload
      for (const c of (await view()).channelsWithPosts()) o.hub.boardChanged(c);
    }
    return reply.code(204).send();
  });
}
