import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { EQUIPMENT_DEFAULTS } from "@ruumble/protocol";
import { EquipmentRefused, foundationSetter, importEquipmentFile } from "../src/equipment.ts";
import { EquipmentSchema, EquipmentService, type ImportEquipmentRequest } from "../src/gen/ruumble/foundation/v1/equipment_pb.js";

const A = "a".repeat(40);
const board = { binders: false, taskboard: true, waveMinutes: 60, clearDays: 3 } as const;

describe("equipment through the foundation (ADR-0038)", () => {
  const imports: ImportEquipmentRequest[] = [];
  let stored = false;
  const transport = createRouterTransport(({ service }) => {
    service(EquipmentService, {
      listEquipment: () => ({}),
      setEquipment: (req) => {
        if (req.channelId === 9) throw new ConnectError("no", Code.PermissionDenied);
        if (req.channelId === 0) throw new ConnectError("no", Code.NotFound);
        if (req.equipment?.waveMinutes === 45) throw new ConnectError("no", Code.InvalidArgument);
        if (req.channelId === 5) throw new ConnectError("minority", Code.Unavailable);
        expect(req.actor).toMatchObject({ certHash: A, session: 7 });
        return { equipment: create(EquipmentSchema, req.equipment) };
      },
      importEquipment: (req) => {
        if (stored) throw new ConnectError("stored already", Code.FailedPrecondition);
        imports.push(req);
        stored = true;
        return { imported: req.channels.length };
      },
    });
  });

  it("set: the foundation's refusals become the REST errors", async () => {
    const set = foundationSetter(transport);
    const actor = { certHash: A, session: 7 };
    expect(await set(actor, 2, board)).toEqual(board);
    await expect(set(actor, 9, board)).rejects.toEqual(new EquipmentRefused("forbidden"));
    await expect(set(actor, 0, board)).rejects.toEqual(new EquipmentRefused("no-board-here"));
    await expect(set(actor, 2, { ...EQUIPMENT_DEFAULTS, waveMinutes: 45 } as never)).rejects.toEqual(new EquipmentRefused("invalid"));
    await expect(set(actor, 5, board)).rejects.toBeInstanceOf(ConnectError); // not the person's fault: an error of the service
  });

  it("equipment.json comes over once and is renamed; nothing to do without it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ruumble-eq-"));
    const file = join(dir, "equipment.json");
    expect(await importEquipmentFile(file, transport)).toBeNull();
    writeFileSync(file, JSON.stringify({ 2: board, x: board, 3: { broken: true } }));
    expect(await importEquipmentFile(file, transport)).toBe(1);
    expect(imports[0]!.channels.map((c) => [c.channelId, c.equipment?.taskboard])).toEqual([[2, true]]);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(`${file}.imported`)).toBe(true);
    // the foundation has equipment already (another service took it over): renamed all the same
    writeFileSync(file, JSON.stringify({ 2: board }));
    expect(await importEquipmentFile(file, transport)).toBe(0);
    expect(existsSync(file)).toBe(false);
  });
});

describe("Equipments.set: the service reads its own writes", () => {
  it("resolves once the change is in the snapshot", async () => {
    const { Equipments } = await import("../src/equipment.ts");
    let snapshot: Record<string, typeof board> = {};
    let waits = 0;
    const eq = new Equipments({
      all: () => snapshot,
      set: async (_a, _id, e) => e,
      // the snapshot with the change comes with the second one
      nextSnapshot: async () => {
        waits++;
        if (waits === 2) snapshot = { 2: board };
      },
    });
    await eq.set({ certHash: A, session: 7 }, 2, board);
    expect(eq.get(2)).toEqual(board);
    expect(waits).toBe(2);
  });
});
