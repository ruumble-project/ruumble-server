import { create } from "@bufbuild/protobuf";
import { EQUIPMENT_DEFAULTS, type Channel, type Equipment, type User, type UserStatus } from "@ruumble/protocol";
import { EquipmentRefused, Equipments } from "../src/equipment.ts";
import { stateOf, type LiveSource, type ServerState } from "../src/foundation.ts";
import { SnapshotSchema, type Snapshot } from "../src/gen/ruumble/foundation/v1/live_pb.js";

type FakeUser = User & { address: string };

/** IPv4 text as the 16 bytes the foundation sends */
const bytesOf = (address: string) => (address ? Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, ...address.split(".").map(Number)]) : new Uint8Array());

/** Fake building as the foundation would report it, for hub and route tests */
export class FakeSource implements LiveSource {
  channels: Channel[] = [
    { id: 0, parent: null, name: "Root", position: 0, links: [], temporary: false },
    { id: 1, parent: 0, name: "1F", position: 0, links: [], temporary: false },
    { id: 2, parent: 1, name: "Office", position: 0, links: [], temporary: false },
    { id: 3, parent: 1, name: "Secret", position: 1, links: [], temporary: false },
  ];
  users: FakeUser[] = [
    { session: 7, name: "Anna", channel: 1, selfMute: false, selfDeaf: false, mute: false, deaf: false, suppress: false, userId: 1, avatar: null, idleMinutes: 0, recording: false, address: "10.0.0.7" },
    { session: 8, name: "Ben", channel: 2, selfMute: false, selfDeaf: false, mute: false, deaf: false, suppress: false, userId: null, avatar: null, idleMinutes: 3, recording: true, address: "10.0.0.8" },
  ];
  hashes: Record<number, string> = { 7: "a".repeat(40), 8: "b".repeat(40) };
  denied: Record<number, number[]> = { 7: [3] };
  listenDenied: Record<number, number[]> = { 7: [2] };
  /** session → channels it listens to */
  listening: Record<number, number[]> = {};
  /** Write everywhere (admins) or only on these channels */
  admins = new Set<number>();
  writeOn: Record<number, number[]> = {};
  textures: Record<number, Uint8Array> = {};
  /** channel → equipment that differs from the defaults, as the foundation keeps it */
  equipment: Record<string, Equipment> = {};
  /** certificate hash → current status, as the foundation puts it on every user with that certificate */
  statuses: Record<string, UserStatus> = {};
  /** false: as a Mumble 1.5 server behind Ice did, hide the listeners; kept while the hub still handles it */
  listenersReadable = true;

  /** what the foundation's Watch would send */
  snapshot(): Snapshot {
    return create(SnapshotSchema, {
      server: { name: "House", version: "1.6.870" },
      channels: this.channels.map((c) => ({ id: c.id, parent: c.parent ?? undefined, name: c.name, position: c.position, links: c.links, temporary: c.temporary, description: c.description ?? "" })),
      equipment: Object.entries(this.equipment).map(([id, e]) => ({ channelId: Number(id), equipment: e })),
      users: this.users.map((u) => {
        const write = this.admins.has(u.session) ? this.channels.map((c) => c.id) : (this.writeOn[u.session] ?? []);
        return {
          session: u.session,
          certHash: this.hashes[u.session] ?? "",
          userId: u.userId ?? undefined,
          name: u.name,
          channelId: u.channel,
          mute: u.mute,
          deaf: u.deaf,
          suppress: u.suppress,
          selfMute: u.selfMute,
          selfDeaf: u.selfDeaf,
          recording: u.recording,
          idleMinutes: u.idleMinutes,
          address: bytesOf(u.address),
          listeningChannelIds: this.listening[u.session] ?? [],
          node: 1,
          status: this.statusOf(this.hashes[u.session]),
          permissions: { enterDenied: this.denied[u.session] ?? [], listenDenied: this.listenDenied[u.session] ?? [], writeRoot: write.includes(0), writeGranted: write },
        };
      }),
    });
  }

  private statusOf(hash: string | undefined) {
    const s = hash ? this.statuses[hash] : undefined;
    return s ? { text: s.text, untilUnixMs: s.until === null ? undefined : BigInt(s.until) } : undefined;
  }

  async certHash(session: number) { return this.hashes[session] ?? null; }
  async canWrite(session: number, channelId: number) { return this.admins.has(session) || !!this.writeOn[session]?.includes(channelId); }
  async texture(userId: number) { return this.textures[userId] ?? null; }
}

/** stands in for the foundation's Watch: `poll()` delivers the fake's current snapshot */
export class FakeLive {
  state: ServerState | null = null;
  private readonly source: FakeSource;
  private readonly onChange: (state: ServerState) => void;

  constructor(source: FakeSource, o: { onChange: (state: ServerState) => void }) {
    this.source = source;
    this.onChange = o.onChange;
  }

  async poll(): Promise<void> {
    this.state = { ...stateOf(this.source.snapshot()), listenersReadable: this.source.listenersReadable };
    if (!this.source.listenersReadable) this.state.listeners = {};
    this.onChange(this.state);
  }
}

/** Connection that collects sent messages */
export function recorder<T>() {
  const sent: T[] = [];
  let closed: { code: number; reason: string } | null = null;
  return {
    sent,
    get closed() { return closed; },
    conn: { send: (m: T) => void sent.push(m), close: (code: number, reason: string) => void (closed = { code, reason }) },
    last: <K extends string>(type: K) => [...sent].reverse().find((m) => (m as { type: string }).type === type) as Extract<T, { type: K }> | undefined,
  };
}

/** a room or floor as the foundation counts them: a child of the root, or not temporary below one */
function roomOrFloor(channels: Channel[], id: number): boolean {
  const c = channels.find((x) => x.id === id);
  if (!c || c.parent === null) return false;
  if (c.parent === 0) return true;
  return !c.temporary && channels.find((x) => x.id === c.parent)?.parent === 0;
}

/** the foundation's EquipmentService on the fake building: checks as the node does, then a new snapshot */
export function fakeEquipments(source: FakeSource, live: { poll(): Promise<void>; state: { equipment: Record<string, Equipment> } | null }): Equipments {
  return new Equipments({
    all: () => live.state?.equipment ?? {},
    set: async (actor, channelId, equipment) => {
      if (!roomOrFloor(source.channels, channelId)) throw new EquipmentRefused("no-board-here");
      if (source.hashes[actor.session] !== actor.certHash || !(await source.canWrite(actor.session, channelId))) throw new EquipmentRefused("forbidden");
      const same = JSON.stringify(equipment) === JSON.stringify(EQUIPMENT_DEFAULTS);
      if (same) delete source.equipment[String(channelId)];
      else source.equipment[String(channelId)] = { ...equipment };
      await live.poll();
      return source.equipment[String(channelId)] ?? EQUIPMENT_DEFAULTS;
    },
  });
}
