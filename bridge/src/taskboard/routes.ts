/**
 * Task board (#29) under /api/taskboard. Everything needs a paired person with a connected plugin (the asker and the
 * helper are named to everyone), a channel with the task board switched on, and Mumble's Enter permission on it. The
 * foundation decides (TaskBoardService: the rules, in the room, Enter, Write); the checks here give the web UI the
 * same answers before asking it.
 *
 *   GET    /api/taskboard/:channelId                   TaskBoardView
 *   POST   /api/taskboard/:channelId                   NewTaskRequest → TaskRequest (only from inside the room)
 *   POST   /api/taskboard/requests/:id/:action         TaskAction → TaskRequest
 *   PUT    /api/taskboard/requests/:id/thanks          NewThanks → TaskRequest (the asker, once done)
 *   DELETE /api/taskboard/:channelId                   every request of the channel (care: Write permission) → CareDone
 *
 * What happened goes out when the foundation's Watch reports it (announce.ts).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { NewTaskRequest, NewThanks, TASK_LIMITS, TaskAction, type Equipment } from "@ruumble/protocol";
import { fail, RateLimiter, type Gate } from "../access.ts";
import { personIdOf, type Hub, type Viewer } from "../hub.ts";
import { TaskRefused, type Tasks } from "./tasks.ts";

export interface TaskBoardRouteOptions {
  tasks: Tasks;
  equipment: { get(channelId: number): Equipment };
  hub: Pick<Hub, "isBoardRoom" | "isFloor" | "mayEnter" | "channelName" | "personById">;
  gate: Gate;
}

export async function taskBoardRoutes(app: FastifyInstance, o: TaskBoardRouteOptions): Promise<void> {
  const writes = new RateLimiter(TASK_LIMITS.perMinute);
  const hasBoard = (id: number) => Number.isInteger(id) && id > 0 && (o.hub.isBoardRoom(id) || o.hub.isFloor(id)) && o.equipment.get(id).taskboard;
  const actor = (viewer: Viewer) => ({ certHash: viewer.certHash, session: viewer.session });

  /** paired and connected, a channel with a task board the viewer may enter */
  function access(req: FastifyRequest, reply: FastifyReply, channelId: number): Viewer | null {
    const viewer = o.gate.viewer(req);
    const refusal = !viewer ? "not-paired" : !hasBoard(channelId) ? "no-board-here" : !o.hub.mayEnter(viewer.session, channelId) ? "forbidden" : null;
    if (refusal) {
      void fail(reply, refusal);
      return null;
    }
    return viewer;
  }

  /** the foundation's answer, or its refusal as the REST error */
  async function decided<T>(reply: FastifyReply, call: () => Promise<T>): Promise<T | FastifyReply> {
    try {
      return await call();
    } catch (e) {
      if (e instanceof TaskRefused) return fail(reply, e.code);
      throw e;
    }
  }

  app.get("/api/taskboard/:channelId", async (req, reply) => {
    const id = Number((req.params as { channelId: string }).channelId);
    if (!access(req, reply, id)) return reply;
    return { channelId: id, name: o.hub.channelName(id), equipment: o.equipment.get(id), requests: o.tasks.list(id) };
  });

  app.post("/api/taskboard/:channelId", async (req, reply) => {
    const id = Number((req.params as { channelId: string }).channelId);
    const viewer = access(req, reply, id);
    if (!viewer) return reply;
    if (viewer.channelId !== id) return fail(reply, "not-in-room");
    const body = NewTaskRequest.safeParse(req.body);
    if (!body.success) return fail(reply, "invalid");
    const { target: targetId, ...input } = body.data;
    let targetCertHash: string | undefined;
    if (targetId) {
      if (targetId === personIdOf(viewer.certHash)) return fail(reply, "invalid");
      const person = o.hub.personById(targetId);
      if (!person) return fail(reply, "not-found");
      targetCertHash = person.certHash;
    }
    if (writes.over(viewer.certHash)) return fail(reply, "rate-limited");
    return decided(reply, () => o.tasks.ask(actor(viewer), id, input, targetCertHash));
  });

  app.post("/api/taskboard/requests/:id/:action", async (req, reply) => {
    const params = req.params as { id: string; action: string };
    const existing = o.tasks.get(params.id);
    if (!existing) return o.gate.viewer(req) ? fail(reply, "not-found") : fail(reply, "not-paired");
    const viewer = access(req, reply, existing.channelId);
    if (!viewer) return reply;
    const action = TaskAction.safeParse(params.action);
    if (!action.success) return fail(reply, "invalid");
    if (writes.over(viewer.certHash)) return fail(reply, "rate-limited");
    return decided(reply, () => o.tasks.act(actor(viewer), params.id, action.data));
  });

  app.put("/api/taskboard/requests/:id/thanks", async (req, reply) => {
    const params = req.params as { id: string };
    const existing = o.tasks.get(params.id);
    if (!existing) return o.gate.viewer(req) ? fail(reply, "not-found") : fail(reply, "not-paired");
    const viewer = access(req, reply, existing.channelId);
    if (!viewer) return reply;
    const body = NewThanks.safeParse(req.body);
    if (!body.success) return fail(reply, "invalid");
    if (writes.over(viewer.certHash)) return fail(reply, "rate-limited");
    return decided(reply, () => o.tasks.thank(actor(viewer), params.id, body.data.motif, body.data.text));
  });

  app.delete("/api/taskboard/:channelId", async (req, reply) => {
    const id = Number((req.params as { channelId: string }).channelId);
    if (!Number.isInteger(id) || id <= 0 || !(o.hub.isBoardRoom(id) || o.hub.isFloor(id))) return o.gate.viewer(req) ? fail(reply, "no-board-here") : fail(reply, "not-paired");
    const viewer = o.gate.viewer(req);
    if (!viewer) return fail(reply, "not-paired");
    return decided(reply, async () => ({ posts: await o.tasks.clear(actor(viewer), id) }));
  });
}
