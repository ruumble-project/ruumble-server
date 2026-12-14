/**
 * Room equipment (#29): what a room or corridor has besides its people. The board is always there; the binders (the
 * Mumble description) can be switched off and the task board on. Kept by the foundation (EquipmentService, site
 * office ADR-0038), which also checks Mumble's Write permission on the channel; every snapshot of its Watch carries
 * the equipment of every channel that differs from EQUIPMENT_DEFAULTS, and every web UI gets it in its snapshot.
 *
 *   GET /api/equipment/:channelId   Equipment of a room or floor (paired)
 *   PUT /api/equipment/:channelId   Equipment → the same (connected, Mumble Write permission on the channel)
 *
 * `equipment.json`, which the service kept before, is taken over once on the first start with the foundation
 * (importEquipmentFile) and then renamed to `equipment.json.imported`.
 */
import { existsSync, readFileSync, renameSync } from "node:fs";
import { Code, ConnectError, createClient, type Transport } from "@connectrpc/connect";
import type { FastifyInstance } from "fastify";
import { EQUIPMENT_DEFAULTS, Equipment } from "@ruumble/protocol";
import { fail, RateLimiter, type Gate } from "./access.ts";
import type { Hub } from "./hub.ts";
import { EquipmentService, type Equipment as FoundationEquipment } from "./gen/ruumble/foundation/v1/equipment_pb.js";

/** why the foundation did not set the equipment, as the REST error */
export class EquipmentRefused extends Error {
  readonly code: "forbidden" | "no-board-here" | "invalid";
  constructor(code: "forbidden" | "no-board-here" | "invalid") {
    super(code);
    this.code = code;
  }
}

/** who changes the equipment: the person and their connected session, whose Write the foundation checks */
export interface Actor {
  certHash: string;
  session: number;
}

/** a foundation equipment as the protocol has it; null when it is not one the web UI offers */
export function equipmentOf(e: FoundationEquipment | undefined): Equipment | null {
  const parsed = Equipment.safeParse(e ? { binders: e.binders, taskboard: e.taskboard, waveMinutes: e.waveMinutes, clearDays: e.clearDays } : null);
  return parsed.success ? parsed.data : null;
}

export interface EquipmentsOptions {
  /** every channel's equipment that differs from the defaults, from the latest snapshot */
  all: () => Record<string, Equipment>;
  /** has the foundation set it; resolves with the channel's equipment afterwards, or throws EquipmentRefused */
  set: (actor: Actor, channelId: number, equipment: Equipment) => Promise<Equipment>;
  /** resolves with the next snapshot, or after the time given (FoundationLive.next) */
  nextSnapshot?: (timeoutMs: number) => Promise<void>;
}

/** the equipment as the rest of the service asks about it */
export class Equipments {
  private readonly o: EquipmentsOptions;

  constructor(o: EquipmentsOptions) {
    this.o = o;
  }

  get(channelId: number): Equipment {
    return this.o.all()[String(channelId)] ?? EQUIPMENT_DEFAULTS;
  }

  /** the channels that were set up, for the snapshot */
  all(): Record<string, Equipment> {
    return this.o.all();
  }

  /** channels with a task board */
  withTaskBoard(): number[] {
    return Object.entries(this.o.all()).filter(([, e]) => e.taskboard).map(([key]) => Number(key));
  }

  /**
   * The foundation sets it; resolves once the change is in the snapshot too (or after `waitMs`), so whatever the
   * service reads next already sees it (ADR-0031: the service reads its own writes).
   */
  async set(actor: Actor, channelId: number, equipment: Equipment, waitMs = 2000): Promise<Equipment> {
    const result = await this.o.set(actor, channelId, equipment);
    const deadline = Date.now() + waitMs;
    while (JSON.stringify(this.get(channelId)) !== JSON.stringify(result) && Date.now() < deadline) {
      await (this.o.nextSnapshot?.(deadline - Date.now()) ?? Promise.resolve());
      if (!this.o.nextSnapshot) break;
    }
    return result;
  }
}

/** EquipmentService.SetEquipment on the node */
export function foundationSetter(transport: Transport): EquipmentsOptions["set"] {
  const client = createClient(EquipmentService, transport);
  return async (actor, channelId, equipment) => {
    try {
      const res = await client.setEquipment({ actor, channelId, equipment });
      return equipmentOf(res.equipment) ?? EQUIPMENT_DEFAULTS;
    } catch (e) {
      if (e instanceof ConnectError) {
        if (e.code === Code.PermissionDenied) throw new EquipmentRefused("forbidden");
        if (e.code === Code.NotFound) throw new EquipmentRefused("no-board-here");
        if (e.code === Code.InvalidArgument) throw new EquipmentRefused("invalid");
      }
      throw e;
    }
  };
}

/**
 * Takes the service's former `equipment.json` over into the foundation, once: imported, or the foundation has
 * equipment already (failed_precondition), the file is renamed to `equipment.json.imported`. Any other failure leaves
 * it for the next start. Returns how many channels came over, or null when there was nothing to do.
 */
export async function importEquipmentFile(file: string, transport: Transport): Promise<number | null> {
  if (!existsSync(file)) return null;
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  const channels = Object.entries(raw).flatMap(([key, value]) => {
    const parsed = Equipment.safeParse(value);
    return /^\d+$/.test(key) && parsed.success ? [{ channelId: Number(key), equipment: parsed.data }] : [];
  });
  let imported = 0;
  try {
    imported = (await createClient(EquipmentService, transport).importEquipment({ channels })).imported;
  } catch (e) {
    if (!(e instanceof ConnectError && e.code === Code.FailedPrecondition)) throw e;
  }
  renameSync(file, `${file}.imported`);
  return imported;
}

export interface EquipmentRouteOptions {
  equipment: Equipments;
  hub: Pick<Hub, "isBoardRoom" | "isFloor">;
  gate: Gate;
  writesPerMinute?: number;
}

export async function equipmentRoutes(app: FastifyInstance, o: EquipmentRouteOptions): Promise<void> {
  const writes = new RateLimiter(o.writesPerMinute ?? 20);
  const channelOf = (params: unknown): number | null => {
    const id = Number((params as { channelId?: string }).channelId);
    return Number.isInteger(id) && id > 0 && (o.hub.isBoardRoom(id) || o.hub.isFloor(id)) ? id : null;
  };

  app.get("/api/equipment/:channelId", async (req, reply) => {
    if (!o.gate.certHash(req)) return fail(reply, "not-paired");
    const id = channelOf(req.params);
    if (id === null) return fail(reply, "no-board-here");
    return o.equipment.get(id);
  });

  app.put("/api/equipment/:channelId", async (req, reply) => {
    const viewer = o.gate.viewer(req);
    if (!viewer) return fail(reply, "not-paired");
    const id = channelOf(req.params);
    if (id === null) return fail(reply, "no-board-here");
    const body = Equipment.safeParse(req.body);
    if (!body.success) return fail(reply, "invalid");
    if (writes.over(viewer.certHash)) return fail(reply, "rate-limited");
    try {
      // the foundation decides whether this person may (Write on the channel, ADR-0031)
      return await o.equipment.set({ certHash: viewer.certHash, session: viewer.session }, id, body.data);
    } catch (e) {
      if (e instanceof EquipmentRefused) return fail(reply, e.code);
      throw e;
    }
  });
}
