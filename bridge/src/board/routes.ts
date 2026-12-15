/**
 * Board REST API (ADR-0011). Everything only for paired users currently present in the room.
 *
 *   GET    /api/board                 board of the current room
 *   POST   /api/board/posts           text/code or image/file (with attachmentId)
 *   POST   /api/board/uploads         raw data up to the maximum file size (building maintenance, default 10 MB), headers X-File-Name (URI-encoded), X-File-Type (else Content-Type)
 *   PATCH  /api/board/posts/:id       edit (everyone present)
 *   DELETE /api/board/posts/:id       delete (author or Mumble admin)
 *   POST   /api/board/posts/:id/copy  copy to another room { channelId } the user may enter (everyone present)
 *   PUT    /api/board/pin                          keep a post on top { postId, title } (A3, everyone present, replaces)
 *   DELETE /api/board/pin                          remove it from the top
 *   PUT    /api/board/posts/:id/tasks/:index      tick or untick one task of a task list (A2, everyone present)
 *   PUT    /api/board/posts/:id/reactions/:kind   set a quick reaction (A1, everyone present)
 *   DELETE /api/board/posts/:id/reactions/:kind   take it back
 *   GET    /api/board/files/:id       attachment (images inline, everything else as download)
 */
import { readFile } from "node:fs/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { CopyRequest, NewPost, PinRequest, PostUpdate, REACTION_KINDS, ReactionKind, TaskToggle, setTask, ticketProjects, type BoardView, type Post, type Reaction, type TicketLinks } from "@ruumble/protocol";
import { fail, RateLimiter, type Gate } from "../access.ts";
import type { Hub, Viewer } from "../hub.ts";
import { detectImage, imageSize, safeFileName } from "./media.ts";
import { BoardRefused, type Board, type BoardActor, type StoredPost } from "./board.ts";

export interface BoardRouteOptions {
  board: Board;
  hub: Hub;
  /** who is asking and their Write permission (access.ts) */
  gate: Gate;
  /** write operations per user and minute */
  writesPerMinute?: number;
}

/** per kind in the fixed order: count, names at the time (oldest first) and whether the viewer is among them */
function aggregate(post: StoredPost, viewerHash: string): Reaction[] {
  return REACTION_KINDS.flatMap((kind) => {
    const of = post.reactions.filter((r) => r.kind === kind);
    return of.length ? [{ kind, count: of.length, names: of.map((r) => r.authorName), mine: of.some((r) => r.authorHash === viewerHash) }] : [];
  });
}

export async function boardRoutes(app: FastifyInstance, o: BoardRouteOptions): Promise<void> {
  const writes = new RateLimiter(o.writesPerMinute ?? 30);
  const rateLimited = (certHash: string) => writes.over(certHash);
  const actor = (v: Viewer): BoardActor => ({ certHash: v.certHash, session: v.session, name: v.name });
  /** the foundation's refusal as the REST error */
  const refused = (reply: FastifyReply, e: unknown) => {
    if (!(e instanceof BoardRefused)) throw e;
    return fail(reply, e.code === "conflict" ? "invalid" : e.code);
  };

  /** paired, Mumble connected (else not-paired), and in a room with a board */
  function room(req: FastifyRequest): { viewer: Viewer } | { error: "not-paired" | "no-board-here" } {
    const viewer = o.gate.viewer(req);
    if (!viewer) return { error: "not-paired" };
    if (!o.hub.isBoardRoom(viewer.channelId)) return { error: "no-board-here" };
    return { viewer };
  }

  /** `isAdmin`: Mumble write permission in the post's room (queried once per request) */
  function toView(p: StoredPost, viewer: Viewer, isAdmin: boolean): Post {
    const mine = p.authorHash === viewer.certHash;
    return {
      id: p.id, channelId: p.channelId, kind: p.kind, text: p.text,
      ...(p.language ? { language: p.language } : {}),
      ...(p.attachment ? { attachment: p.attachment } : {}),
      authorName: p.authorName, mine,
      canDelete: mine || isAdmin,
      createdAt: p.createdAt, updatedAt: p.updatedAt,
      ...(p.updatedByName ? { updatedByName: p.updatedByName } : {}),
      ...(p.copiedFrom ? { copiedFrom: p.copiedFrom } : {}),
      reactions: aggregate(p, viewer.certHash),
    };
  }

  const maxFileBytes = async () => (await o.board.settings()).maxFileMB * 1024 * 1024;

  app.get("/api/board", async (req, reply) => {
    const r = room(req);
    if ("error" in r) return fail(reply, r.error);
    const { viewer } = r;
    const isAdmin = await o.gate.mayWrite(viewer, viewer.channelId);
    const stored = await o.board.list(viewer.channelId);
    const posts = stored.map((p) => toView(p, viewer, isAdmin));
    // only projects mentioned in this room: which projects other rooms link stays there
    const learned = await o.board.ticketLinks();
    const tickets: TicketLinks = {};
    for (const project of ticketProjects(stored.map((p) => p.text).join("\n"))) if (Object.hasOwn(learned, project)) tickets[project] = learned[project]!;
    const view: BoardView = { channelId: viewer.channelId, channelName: o.hub.channelName(viewer.channelId), posts, pinned: await o.board.pinned(viewer.channelId), tickets, maxFileBytes: await maxFileBytes() };
    return view;
  });

  app.post("/api/board/posts", async (req, reply) => {
    const r = room(req);
    if ("error" in r) return fail(reply, r.error);
    const { viewer } = r;
    const body = NewPost.safeParse(req.body);
    if (!body.success) return fail(reply, "invalid");
    const input = body.data;
    if (rateLimited(viewer.certHash)) return fail(reply, "rate-limited");
    let attachmentName: string | undefined;
    if (input.kind === "image" || input.kind === "file") {
      const att = input.attachmentId ? o.board.attachment(input.attachmentId) : null;
      if (!att) return fail(reply, "invalid");
      if (input.kind === "image" && !att.mime.startsWith("image/")) return fail(reply, "bad-type");
      attachmentName = safeFileName(input.attachmentName);
    } else if (input.attachmentId || !input.text.trim()) {
      return fail(reply, "invalid");
    }
    let post: StoredPost;
    try {
      post = await o.board.create(actor(viewer), {
        channelId: viewer.channelId, kind: input.kind, text: input.text,
        ...(input.language ? { language: input.language } : {}),
        ...(input.attachmentId ? { attachmentId: input.attachmentId, attachmentName } : {}),
      });
    } catch (e) {
      return refused(reply, e);
    }
    return reply.code(201).send(toView(post, viewer, await o.gate.mayWrite(viewer, viewer.channelId)));
  });

  // raw data upload (images and files): streamed into a temporary file while it is hashed, never held in memory.
  // The limit is the one set now (ADR-0016); a request without a board or with a declared size above it is turned
  // away before anything is read, a body that turns out larger stops being read at the limit.
  app.addContentTypeParser("*", (_req, payload, done) => done(null, payload));
  const uploadGate = async (req: FastifyRequest, reply: FastifyReply) => {
    const r = room(req);
    if ("error" in r) return fail(reply, r.error);
    if (Number(req.headers["content-length"]) > (await maxFileBytes())) return fail(reply, "too-large");
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
  };
  app.post("/api/board/uploads", { onRequest: uploadGate }, async (req, reply) => {
    const body = req.body as AsyncIterable<Uint8Array> | undefined;
    if (!body || typeof body[Symbol.asyncIterator] !== "function") return fail(reply, "invalid");
    const viewer = o.gate.viewer(req);
    if (!viewer) return fail(reply, "not-paired");
    const file = await o.board.receive(body, await maxFileBytes());
    if (file === "too-large") return fail(reply, "too-large");
    if (file.size === 0) {
      o.board.discard(file);
      return fail(reply, "invalid");
    }
    // always check the image type from the bytes; SVG and everything else counts as a file (never inline, ADR-0011)
    const imageMime = detectImage(file.head);
    // The web UI always sends application/octet-stream (otherwise Fastify's JSON and text parsers kick in)
    // and the actual type in X-File-Type
    const declared = String(req.headers["x-file-type"] || req.headers["content-type"] || "application/octet-stream").split(";")[0]!.trim().toLowerCase();
    const mime = imageMime ?? (/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(declared) && !declared.startsWith("image/") ? declared : "application/octet-stream");
    // the size is in the first bytes, except for a JPEG with very large metadata: then from the whole (image) file
    const dims = imageMime ? (imageSize(file.head, imageMime) ?? (file.size > file.head.length ? imageSize(await readFile(file.tmp), imageMime) : null)) : null;
    const att = await o.board.adopt(actor(viewer), file, mime, dims ?? undefined);
    return reply.code(201).send({ ...att, name: safeFileName(req.headers["x-file-name"] as string | undefined), image: !!imageMime });
  });

  app.patch<{ Params: { id: string } }>("/api/board/posts/:id", async (req, reply) => {
    const r = room(req);
    if ("error" in r) return fail(reply, r.error);
    const post = await o.board.get(req.params.id);
    if (!post) return fail(reply, "not-found");
    if (post.channelId !== r.viewer.channelId) return fail(reply, "not-in-room");
    const body = PostUpdate.safeParse(req.body);
    if (!body.success || ((post.kind === "text" || post.kind === "code") && !body.data.text.trim())) return fail(reply, "invalid");
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
    try {
      // a whole-text edit replaces what is there: made on the version just read
      const updated = await o.board.update(actor(r.viewer), post.id, { text: body.data.text, ...(body.data.language ? { language: body.data.language } : {}) }, post.updatedAt);
      return toView(updated, r.viewer, await o.gate.mayWrite(r.viewer, post.channelId));
    } catch (e) {
      return refused(reply, e);
    }
  });

  app.delete<{ Params: { id: string } }>("/api/board/posts/:id", async (req, reply) => {
    const r = room(req);
    if ("error" in r) return fail(reply, r.error);
    const post = await o.board.get(req.params.id);
    if (!post) return fail(reply, "not-found");
    if (post.channelId !== r.viewer.channelId) return fail(reply, "not-in-room");
    const allowed = post.authorHash === r.viewer.certHash || (await o.gate.mayWrite(r.viewer, post.channelId));
    if (!allowed) return fail(reply, "forbidden");
    try {
      await o.board.delete(actor(r.viewer), post.id);
    } catch (e) {
      return refused(reply, e);
    }
    return reply.code(204).send();
  });

  // copy to another room: the one exception to "only the room you are in" (ADR-0011): a room the user may enter in
  // Mumble, so nobody reaches a board they could not open. A new post by the user there, with where it came from;
  // tasks keep their ticks, reactions and "kept on top" stay behind. The people in the target room get the notice.
  app.post<{ Params: { id: string } }>("/api/board/posts/:id/copy", async (req, reply) => {
    const r = room(req);
    if ("error" in r) return fail(reply, r.error);
    const { viewer } = r;
    const body = CopyRequest.safeParse(req.body);
    if (!body.success) return fail(reply, "invalid");
    const post = await o.board.get(req.params.id);
    if (!post) return fail(reply, "not-found");
    if (post.channelId !== viewer.channelId) return fail(reply, "not-in-room");
    const target = body.data.channelId;
    if (target === viewer.channelId || !o.hub.isBoardRoom(target)) return fail(reply, "no-board-here");
    if (!o.hub.mayEnter(viewer.session, target)) return fail(reply, "forbidden");
    if (rateLimited(viewer.certHash)) return fail(reply, "rate-limited");
    let copy: StoredPost;
    try {
      // the foundation names where it came from; a copy of a copy keeps naming the original author
      copy = await o.board.copy(actor(viewer), post.id, target);
    } catch (e) {
      return refused(reply, e);
    }
    return reply.code(201).send(toView(copy, viewer, await o.gate.mayWrite(viewer, target)));
  });

  // kept on top (A3): one post per room, everyone present may set, replace and remove it; no Mumble notice
  app.put("/api/board/pin", async (req, reply) => {
    const r = room(req);
    if ("error" in r) return fail(reply, r.error);
    const body = PinRequest.safeParse(req.body);
    if (!body.success) return fail(reply, "invalid");
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
    const post = await o.board.get(body.data.postId);
    if (!post || post.channelId !== r.viewer.channelId) return fail(reply, "not-found");
    try {
      return await o.board.pin(actor(r.viewer), body.data.postId, body.data.title);
    } catch (e) {
      return refused(reply, e);
    }
  });
  app.delete("/api/board/pin", async (req, reply) => {
    const r = room(req);
    if ("error" in r) return fail(reply, r.error);
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
    try {
      await o.board.unpin(actor(r.viewer));
    } catch (e) {
      return refused(reply, e);
    }
    return reply.code(204).send();
  });

  // task lists (A2): only "task N done / not done", the service changes exactly that line. The edit names the version
  // it was made on; when someone else changed the post meanwhile, it is done again on the new text, so two people
  // ticking at the same time do not overwrite each other. Counts as an edit ("last edited by"), no Mumble notice.
  app.put<{ Params: { id: string; index: string } }>("/api/board/posts/:id/tasks/:index", async (req, reply) => {
    const r = room(req);
    if ("error" in r) return fail(reply, r.error);
    const body = TaskToggle.safeParse(req.body);
    if (!body.success || !/^\d{1,4}$/.test(req.params.index)) return fail(reply, "invalid");
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
    for (let attempt = 0; ; attempt++) {
      const post = await o.board.get(req.params.id);
      if (!post) return fail(reply, "not-found");
      if (post.channelId !== r.viewer.channelId) return fail(reply, "not-in-room");
      const text = post.kind === "text" ? setTask(post.text, Number(req.params.index), body.data.done) : null;
      if (text === null) return fail(reply, "invalid"); // not a task list (any more) or no such task
      // already in that state (e.g. two people ticked the same task): no edit
      if (text === post.text) return toView(post, r.viewer, await o.gate.mayWrite(r.viewer, post.channelId));
      try {
        const updated = await o.board.update(actor(r.viewer), post.id, { text, ...(post.language ? { language: post.language } : {}) }, post.updatedAt);
        return toView(updated, r.viewer, await o.gate.mayWrite(r.viewer, post.channelId));
      } catch (e) {
        if (!(e instanceof BoardRefused && e.code === "conflict" && attempt < 3)) return refused(reply, e);
      }
    }
  });

  // quick reactions (A1): no Mumble notice and no "edited by"; those present reload the board
  const reactRoute = (on: boolean) => async (req: FastifyRequest<{ Params: { id: string; kind: string } }>, reply: FastifyReply) => {
    const r = room(req);
    if ("error" in r) return fail(reply, r.error);
    const kind = ReactionKind.safeParse(req.params.kind);
    if (!kind.success) return fail(reply, "invalid");
    const post = await o.board.get(req.params.id);
    if (!post) return fail(reply, "not-found");
    if (post.channelId !== r.viewer.channelId) return fail(reply, "not-in-room");
    if (rateLimited(r.viewer.certHash)) return fail(reply, "rate-limited");
    try {
      return toView(await o.board.react(actor(r.viewer), post.id, kind.data, on), r.viewer, await o.gate.mayWrite(r.viewer, post.channelId));
    } catch (e) {
      return refused(reply, e);
    }
  };
  app.put<{ Params: { id: string; kind: string } }>("/api/board/posts/:id/reactions/:kind", reactRoute(true));
  app.delete<{ Params: { id: string; kind: string } }>("/api/board/posts/:id/reactions/:kind", reactRoute(false));

  app.get<{ Params: { id: string }; Querystring: { download?: string } }>("/api/board/files/:id", async (req, reply) => {
    const r = room(req);
    if ("error" in r) return fail(reply, r.error);
    if (!/^[0-9a-f]{64}$/.test(req.params.id)) return fail(reply, "not-found");
    // only attachments of posts in the current room
    const post = (await o.board.list(r.viewer.channelId)).find((p) => p.attachment?.id === req.params.id);
    if (!post?.attachment) return fail(reply, "not-found");
    const a = post.attachment;
    const file = await o.board.openFile(a.id);
    if (!file) return fail(reply, "not-found");
    const inline = a.mime.startsWith("image/") && req.query.download === undefined;
    const name = encodeURIComponent(a.name || "file");
    return reply
      .header("Content-Type", a.mime)
      .header("Content-Length", a.size)
      .header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "private, max-age=3600")
      .header("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${name}`)
      .send(file);
  });
}
