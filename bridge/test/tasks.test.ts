import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EQUIPMENT_DEFAULTS } from "@ruumble/protocol";
import { personIdOf } from "../src/hub.ts";
import { FORGOTTEN_AFTER_MS, Tasks, importTaskFile } from "../src/taskboard/tasks.ts";
import { FakeLive, FakeSource, fakeTaskBoard } from "./fake.ts";

const A = "a".repeat(40), B = "b".repeat(40);

async function setup(now = () => Date.now()) {
  const source = new FakeSource();
  source.equipment["2"] = { ...EQUIPMENT_DEFAULTS, taskboard: true };
  const live = new FakeLive(source, { onChange: () => {} });
  await live.poll();
  const transport = fakeTaskBoard(source, live, () => {});
  const tasks = new Tasks({ requests: () => live.state?.taskRequests ?? [], transport, now });
  return { source, live, tasks, transport };
}

describe("task board through the foundation (ADR-0038)", () => {
  it("a command returns with the snapshot that holds it; the board view reads it", async () => {
    const { tasks } = await setup();
    const r = await tasks.ask({ certHash: B, session: 8 }, 2, { text: "Export times out" });
    expect(tasks.list(2).map((x) => x.id)).toEqual([r.id]);
    expect(tasks.summary(2)).toMatchObject({ open: 1, asking: [personIdOf(B)] });
    await expect(tasks.ask({ certHash: A, session: 7 }, 2, { text: "x" })).rejects.toMatchObject({ code: "forbidden" }); // not in the room
  });

  it("a helper who left: one reminder, then never again", async () => {
    let now = Date.now();
    const { tasks } = await setup(() => now);
    const r = await tasks.ask({ certHash: B, session: 8 }, 2, { text: "Help" });
    await tasks.act({ certHash: A, session: 7 }, r.id, "take");
    const gone = () => false;
    expect(tasks.forgotten(gone)).toEqual([]); // not an hour yet
    now += FORGOTTEN_AFTER_MS + 60_000;
    expect(tasks.forgotten(() => true)).toEqual([]); // the helper is around
    expect(tasks.forgotten(gone).map((x) => x.id)).toEqual([r.id]);
    expect(await tasks.markReminded(r.id)).toBe(true);
    expect(await tasks.markReminded(r.id)).toBe(false); // another service was first
    expect(tasks.forgotten(gone)).toEqual([]);
  });

  it("taskboard.json comes over once, people by their certificate, and is renamed", async () => {
    const { tasks, transport } = await setup();
    const file = join(mkdtempSync(join(tmpdir(), "ruumble-tasks-")), "taskboard.json");
    const anna = { person: personIdOf(A), name: "Anna" }, stranger = { person: "f".repeat(16), name: "X" };
    writeFileSync(file, JSON.stringify([
      { id: "r1", channelId: 2, text: "Old one", asker: anna, plus: [], state: "open", createdAt: 1, changedAt: 1, reminded: true },
      { id: "r2", channelId: 2, text: "Unknown asker", asker: stranger, plus: [], state: "open", createdAt: 1, changedAt: 1 },
      { broken: true },
    ]));
    const certOf = (person: string) => (person === anna.person ? A : null);
    expect(await importTaskFile(file, transport, certOf)).toBe(1);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(`${file}.imported`)).toBe(true);
    expect(tasks.get("r1")).toMatchObject({ asker: anna, text: "Old one" });
    expect(await importTaskFile(file, transport, certOf)).toBeNull(); // nothing left to do
  });
});
