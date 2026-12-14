/**
 * The task board's requests (#29), kept by the foundation (TaskBoardService, site office ADR-0038). The foundation
 * holds the rules and decides; the web UI keeps the same rules (applyTaskAction in protocol) to show the right
 * buttons. The service reads the requests from the latest snapshot and sends the commands for the person acting.
 * The former `taskboard.json` is taken over once at start (importTaskFile) and then renamed to `*.imported`.
 */
import { existsSync, readFileSync, renameSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createClient, type Client, type Transport } from "@connectrpc/connect";
import { TASK_ACTIONS, THANKS_MOTIFS, TaskRequest, summarizeTasks, type NewTaskRequest, type TaskAction, type TaskBoardSummary, type TaskEvent, type TaskEventKind, type TaskPerson, type TaskRefusal, type ThanksMotif } from "@ruumble/protocol";
import { personIdOf } from "../hub.ts";
import {
  TaskBoardService,
  TaskRequestSchema,
  TaskState as FState,
  type TaskEvent as FTaskEvent,
  type TaskRequest as FTaskRequest,
} from "../gen/ruumble/foundation/v1/taskboard_pb.js";
import type { Person as FPerson } from "../gen/ruumble/foundation/v1/board_pb.js";

/** a helper who left: the asker is asked whether it is done after this long */
export const FORGOTTEN_AFTER_MS = 60 * 60_000;

const STATES = { [FState.OPEN]: "open", [FState.HELPING]: "helping", [FState.DONE]: "done" } as const;
const KINDS: TaskEventKind[] = ["asked", "plus", "taken", "back", "done", "solved", "reopened", "thanks"];

const personOf = (p: FPerson): TaskPerson => ({ person: personIdOf(p.certHash), name: p.name });

/** a foundation request as the web UI has it; null for one it cannot show */
export function requestOf(r: FTaskRequest): TaskRequest | null {
  const parsed = TaskRequest.safeParse({
    id: r.id,
    channelId: r.channelId,
    text: r.text,
    ...(r.until ? { until: r.until } : {}),
    ...(r.talk ? { talk: true } : {}),
    ...(r.look ? { look: true } : {}),
    asker: r.asker ? personOf(r.asker) : undefined,
    ...(r.target ? { target: personOf(r.target) } : {}),
    ...(r.helper ? { helper: personOf(r.helper) } : {}),
    plus: r.plus.map(personOf),
    state: STATES[r.state as keyof typeof STATES],
    createdAt: Number(r.createdAtUnixMs),
    changedAt: Number(r.changedAtUnixMs),
    ...(r.doneAtUnixMs ? { doneAt: Number(r.doneAtUnixMs) } : {}),
    ...(r.selfSolved ? { selfSolved: true } : {}),
    ...(r.thanks ? { thanks: { motif: THANKS_MOTIFS[r.thanks.motif - 1], text: r.thanks.text, at: Number(r.thanks.atUnixMs) } } : {}),
  });
  return parsed.success ? parsed.data : null;
}

/** a foundation event as the web UI has it, with the room's name */
export function eventOf(e: FTaskEvent, room: string): TaskEvent | null {
  const kind = KINDS[e.kind - 1];
  if (!kind || !e.by || !e.asker) return null;
  return {
    kind,
    channelId: e.channelId,
    room,
    requestId: e.requestId,
    by: personOf(e.by),
    text: e.text,
    asker: personOf(e.asker),
    ...(e.target ? { target: personOf(e.target) } : {}),
    ...(e.helper ? { helper: personOf(e.helper) } : {}),
    affected: e.affected,
    ...(e.thanks ? { thanks: { motif: THANKS_MOTIFS[e.thanks.motif - 1]!, text: e.thanks.text, at: Number(e.thanks.atUnixMs) } } : {}),
    at: Number(e.atUnixMs),
  };
}

/** why the foundation did not do it, as the REST error */
export class TaskRefused extends Error {
  readonly code: TaskRefusal | "no-board-here";
  constructor(code: TaskRefusal | "no-board-here") {
    super(code);
    this.code = code;
  }
}

/** the person acting and their connected session, which the foundation checks (in the room, Enter, Write) */
export interface Actor {
  certHash: string;
  session: number;
}

export interface TasksOptions {
  /** every request from the latest snapshot */
  requests: () => FTaskRequest[];
  transport: Transport;
  /** resolves once a snapshot at or after this log position has arrived (FoundationLive.caughtUp) */
  caughtUp?: (index: bigint) => Promise<void>;
  now?: () => number;
}

export class Tasks {
  private readonly o: TasksOptions;
  private readonly client: Client<typeof TaskBoardService>;

  constructor(o: TasksOptions) {
    this.o = o;
    this.client = createClient(TaskBoardService, o.transport);
  }

  private all(): TaskRequest[] {
    return this.o.requests().flatMap((r) => requestOf(r) ?? []);
  }

  /** the requests of a channel as the web UI sees them: newest first */
  list(channelId: number): TaskRequest[] {
    return this.all().filter((r) => r.channelId === channelId).sort((a, b) => b.createdAt - a.createdAt);
  }

  get(id: string): TaskRequest | null {
    return this.all().find((r) => r.id === id) ?? null;
  }

  count(channelId: number): number {
    return this.all().filter((r) => r.channelId === channelId).length;
  }

  summary(channelId: number): TaskBoardSummary {
    return summarizeTasks(this.all().filter((r) => r.channelId === channelId));
  }

  /** requests being helped for FORGOTTEN_AFTER_MS whose helper is not around, not reminded yet */
  forgotten(isAround: (person: string) => boolean): TaskRequest[] {
    const limit = (this.o.now ?? Date.now)() - FORGOTTEN_AFTER_MS;
    const reminded = new Set(this.o.requests().filter((r) => r.reminded).map((r) => r.id));
    return this.all().filter((r) => r.state === "helping" && !reminded.has(r.id) && r.changedAt <= limit && r.helper && !isAround(r.helper.person));
  }

  /** runs a command; waits until the snapshot has it; foundation refusals become TaskRefused */
  private async run<T extends { position?: { appliedIndex: bigint } }>(call: () => Promise<T>, notFound: TaskRefusal | "no-board-here"): Promise<T> {
    let res: T;
    try {
      res = await call();
    } catch (e) {
      if (e instanceof ConnectError) {
        if (e.code === Code.NotFound) throw new TaskRefused(notFound);
        if (e.code === Code.PermissionDenied) throw new TaskRefused("forbidden");
        if (e.code === Code.FailedPrecondition || e.code === Code.InvalidArgument) throw new TaskRefused("invalid");
      }
      throw e;
    }
    if (res.position && this.o.caughtUp) await this.o.caughtUp(res.position.appliedIndex);
    return res;
  }

  private request(r: FTaskRequest | undefined): TaskRequest {
    const out = r ? requestOf(r) : null;
    if (!out) throw new Error("the foundation answered without a request");
    return out;
  }

  async ask(actor: Actor, channelId: number, input: Omit<NewTaskRequest, "target">, targetCertHash?: string): Promise<TaskRequest> {
    const res = await this.run(() => this.client.ask({ actor, channelId, text: input.text, until: input.until ?? "", talk: !!input.talk, look: !!input.look, targetCertHash: targetCertHash ?? "" }), "no-board-here");
    return this.request(res.request);
  }

  async act(actor: Actor, requestId: string, action: TaskAction): Promise<TaskRequest> {
    const res = await this.run(() => this.client.act({ actor, requestId, action: TASK_ACTIONS.indexOf(action) + 1 }), "not-found");
    return this.request(res.request);
  }

  async thank(actor: Actor, requestId: string, motif: ThanksMotif, text: string): Promise<TaskRequest> {
    const res = await this.run(() => this.client.thank({ actor, requestId, motif: THANKS_MOTIFS.indexOf(motif) + 1, text }), "not-found");
    return this.request(res.request);
  }

  /** every request of a room or floor (care, Write) */
  async clear(actor: Actor, channelId: number): Promise<number> {
    return (await this.run(() => this.client.clearRequests({ actor, channelId }), "no-board-here")).removed;
  }

  /** true when this service is the one to remind the asker (no other did) */
  async markReminded(requestId: string): Promise<boolean> {
    try {
      await this.run(() => this.client.markReminded({ requestId }), "not-found");
      return true;
    } catch (e) {
      if (e instanceof TaskRefused) return false;
      throw e;
    }
  }
}

/**
 * Takes the service's former `taskboard.json` over into the foundation, once: imported, or the foundation has requests
 * already (failed_precondition), the file is renamed to `taskboard.json.imported`. Returns how many came over, or null
 * when there was nothing to do. The file names people by their person id, which the foundation cannot turn back into a
 * certificate: `certHashOf` does, from the people the service knows (pairing); requests of anyone unknown stay behind.
 */
export async function importTaskFile(file: string, transport: Transport, certHashOf: (personId: string) => string | null): Promise<number | null> {
  if (!existsSync(file)) return null;
  const raw = JSON.parse(readFileSync(file, "utf8")) as unknown[];
  const person = (p: TaskPerson | undefined) => {
    const certHash = p ? certHashOf(p.person) : null;
    return p && certHash ? { certHash, name: p.name } : undefined;
  };
  const requests = raw.flatMap((item) => {
    const parsed = TaskRequest.safeParse(item);
    if (!parsed.success) return [];
    const r = parsed.data;
    const asker = person(r.asker);
    if (!asker) return [];
    return [create(TaskRequestSchema, {
      id: r.id,
      channelId: r.channelId,
      text: r.text,
      until: r.until ?? "",
      talk: !!r.talk,
      look: !!r.look,
      asker,
      target: person(r.target),
      helper: person(r.helper),
      plus: r.plus.flatMap((p) => person(p) ?? []),
      state: r.state === "open" ? FState.OPEN : r.state === "helping" ? FState.HELPING : FState.DONE,
      createdAtUnixMs: BigInt(r.createdAt),
      changedAtUnixMs: BigInt(r.changedAt),
      doneAtUnixMs: BigInt(r.doneAt ?? 0),
      selfSolved: !!r.selfSolved,
      thanks: r.thanks ? { motif: THANKS_MOTIFS.indexOf(r.thanks.motif) + 1, text: r.thanks.text, atUnixMs: BigInt(r.thanks.at) } : undefined,
      reminded: (item as { reminded?: boolean }).reminded === true,
    })];
  });
  let imported = 0;
  try {
    imported = (await createClient(TaskBoardService, transport).importRequests({ requests })).imported;
  } catch (e) {
    if (!(e instanceof ConnectError && e.code === Code.FailedPrecondition)) throw e;
  }
  renameSync(file, `${file}.imported`);
  return imported;
}
