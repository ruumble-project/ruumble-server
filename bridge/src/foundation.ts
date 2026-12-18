/**
 * The live state from the foundation (site office ADR-0031, ADR-0038): one `Watch` on the node's Unix socket, a
 * snapshot first and a new one after every change. Replaces Ice polling (ADR-0002): channels, everyone on every node,
 * who listens where, and each session's permissions (Enter, Listen, Write), which the foundation works out itself.
 */
import { connect as netConnect } from "node:net";
import { createClient, type Client, type Transport } from "@connectrpc/connect";
import { Http2SessionManager, createConnectTransport } from "@connectrpc/connect-node";
import type { Channel, Equipment, User, UserStatus } from "@ruumble/protocol";
import { LiveService, type Snapshot } from "./gen/ruumble/foundation/v1/live_pb.js";
import type { BoardEvent as FoundationBoardEvent } from "./gen/ruumble/foundation/v1/board_pb.js";
import type { DeviceKey as FoundationKey } from "./gen/ruumble/foundation/v1/pairing_pb.js";
import type { TaskEvent as FoundationTaskEvent, TaskRequest as FoundationTaskRequest } from "./gen/ruumble/foundation/v1/taskboard_pb.js";
import { equipmentOf } from "./equipment.ts";
import { statusOf } from "./status.ts";

export interface ServerState {
  channels: Channel[];
  users: (User & { address: string })[];
  info: { name: string; version: string };
  /** channel → sessions listening there */
  listeners: Record<string, number[]>;
  /** always true with the foundation; kept for the hub, which falls back to what web UIs report (Mumble 1.5) */
  listenersReadable: boolean;
  /** session → channel → false if access is denied */
  canEnter: Map<number, Record<string, boolean>>;
  /** session → channel → false if Mumble's Listen permission is missing (#19) */
  canListen: Map<number, Record<string, boolean>>;
  /** session → channels whose stored data it may tend: every room, floor and the root channel for building admins
   * (Write on the root channel), none otherwise (ADR-0014) */
  care: Map<number, number[]>;
  /** certificate hash → the person's current status (ADR-0018), from the foundation; expired ones are gone */
  statuses: Map<string, UserStatus>;
  /** channel → equipment, for the channels whose equipment differs from the defaults (#29), from the foundation */
  equipment: Record<string, Equipment>;
  /** every task board request, oldest first, as the foundation keeps them (taskboard/tasks.ts reads them) */
  taskRequests: FoundationTaskRequest[];
  /** every key of a paired browser, by the SHA-256 of its token (pairing.ts reads them) */
  keys: FoundationKey[];
  /** registered user id → hash of their avatar ("" without one), so the avatar cache fetches changed ones */
  textureHashes: Map<number, string>;
}

/** What the rest of the service asks about sessions; answered from the latest snapshot. */
export interface LiveSource {
  /** SHA1 hex of the session's certificate, `null` without one or for an unknown session */
  certHash(session: number): Promise<string | null>;
  /** Write permission (Mumble's) on a channel, e.g. for deleting other people's board posts (ADR-0011) */
  canWrite(session: number, channelId: number): Promise<boolean>;
  /** avatar image of a registered user, `null` without one (site office ADR-0041) */
  texture(userId: number): Promise<Uint8Array | null>;
}

/** where care is offered: the root channel (building), floors and rooms that can have a board */
export function careChannels(channels: readonly Channel[]): number[] {
  const floors = new Set(channels.filter((c) => c.parent === 0).map((c) => c.id));
  return channels.filter((c) => c.id === 0 || floors.has(c.id) || (c.parent !== null && floors.has(c.parent) && !c.temporary)).map((c) => c.id);
}

/** 16-byte address as text; IPv4 in IPv6 (::ffff:a.b.c.d) becomes a.b.c.d. */
export function formatAddress(bytes: Uint8Array | number[] | null | undefined): string {
  const b = Array.from(bytes ?? []);
  if (b.length !== 16) return "";
  if (b.slice(0, 10).every((x) => x === 0) && b[10] === 0xff && b[11] === 0xff) return b.slice(12).join(".");
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(((b[i]! << 8) | b[i + 1]!).toString(16));
  return groups.join(":");
}

const denied = (ids: readonly number[]): Record<string, boolean> => Object.fromEntries(ids.map((id) => [String(id), false]));

/** the service's view of a foundation snapshot */
export function stateOf(snap: Snapshot): ServerState {
  const channels: Channel[] = snap.channels.map((c) => ({
    id: c.id,
    parent: c.parent ?? null,
    name: c.name,
    position: c.position,
    links: [...c.links],
    temporary: c.temporary,
    description: c.description,
  }));
  const careIds = careChannels(channels);
  const listeners: Record<string, number[]> = {};
  const canEnter = new Map<number, Record<string, boolean>>();
  const canListen = new Map<number, Record<string, boolean>>();
  const care = new Map<number, number[]>();
  const statuses = new Map<string, UserStatus>();
  for (const u of snap.users) {
    const status = statusOf(u.status);
    if (status && u.certHash) statuses.set(u.certHash, status);
    for (const ch of u.listeningChannelIds) (listeners[String(ch)] ??= []).push(u.session);
    canEnter.set(u.session, denied(u.permissions?.enterDenied ?? []));
    canListen.set(u.session, denied(u.permissions?.listenDenied ?? []));
    care.set(u.session, u.permissions?.writeRoot ? careIds : []);
  }
  return {
    channels,
    users: snap.users.map((u) => ({
      session: u.session,
      name: u.name,
      channel: u.channelId,
      selfMute: u.selfMute,
      selfDeaf: u.selfDeaf,
      mute: u.mute,
      deaf: u.deaf,
      suppress: u.suppress,
      userId: u.userId ?? null,
      avatar: null, // set by the hub from the avatar cache
      idleMinutes: u.idleMinutes,
      recording: u.recording,
      address: formatAddress(u.address),
    })),
    info: { name: snap.server?.name ?? "", version: snap.server?.version ?? "" },
    listeners,
    listenersReadable: true,
    canEnter,
    canListen,
    care,
    statuses,
    taskRequests: snap.taskRequests,
    keys: snap.keys,
    textureHashes: new Map(snap.users.flatMap((u) => (u.userId === undefined ? [] : [[u.userId, u.textureHash] as const]))),
    equipment: Object.fromEntries(snap.equipment.flatMap((c) => {
      const e = equipmentOf(c.equipment);
      return e ? [[String(c.channelId), e]] : [];
    })),
  };
}

export interface FoundationOptions {
  /** the node's API socket, e.g. /run/ruumble/foundation.sock */
  socket: string;
  onChange: (state: ServerState) => void;
  /** the stream is open and the first snapshot arrived (true), or it broke (false) */
  onConnected?: (connected: boolean) => void;
  /** the node is outside the majority: reads may be stale, commands are refused (ADR-0031) */
  onMinority?: (minority: boolean) => void;
  onError?: (error: unknown) => void;
  /** something happened on a task board; comes before the snapshot that holds the change */
  onTaskEvent?: (event: FoundationTaskEvent) => void;
  /** something happened on a board */
  onBoardEvent?: (event: FoundationBoardEvent) => void;
  /** wait before opening the stream again after it broke; 1 s */
  retryMs?: number;
}

/** The service's one Watch on its node, opened again whenever it breaks. */
export class FoundationLive implements LiveSource {
  private readonly o: FoundationOptions;
  private readonly client: Client<typeof LiveService>;
  private readonly session: Http2SessionManager;
  /** the connection to the node, for the other services of the API (statuses) */
  readonly transport: Transport;
  private abort = new AbortController();
  private snap: Snapshot | null = null;
  private minority: boolean | null = null;
  private waiting: (() => void)[] = [];
  /** log position of the latest snapshot */
  private applied = 0n;
  state: ServerState | null = null;

  constructor(o: FoundationOptions) {
    this.o = o;
    this.session = new Http2SessionManager("http://foundation", {}, { createConnection: () => netConnect(o.socket) });
    this.transport = createConnectTransport({ baseUrl: "http://foundation", httpVersion: "2", sessionManager: this.session });
    this.client = createClient(LiveService, this.transport);
  }

  start(): void {
    void this.loop();
  }

  stop(): void {
    this.abort.abort();
    this.session.abort();
  }

  private async loop(): Promise<void> {
    const signal = this.abort.signal;
    while (!signal.aborted) {
      let connected = false;
      try {
        for await (const res of this.client.watch({}, { signal })) {
          const minority = res.position?.minority ?? false;
          if (minority !== this.minority) {
            this.minority = minority;
            this.o.onMinority?.(minority);
          }
          if (res.event.case === "taskEvent") this.o.onTaskEvent?.(res.event.value);
          if (res.event.case === "boardEvent") this.o.onBoardEvent?.(res.event.value);
          if (res.event.case !== "snapshot") continue;
          this.snap = res.event.value;
          this.applied = res.position?.appliedIndex ?? 0n;
          this.state = stateOf(res.event.value);
          if (!connected) {
            connected = true;
            this.o.onConnected?.(true);
          }
          this.o.onChange(this.state);
          for (const w of this.waiting.splice(0)) w();
        }
      } catch (e) {
        if (!signal.aborted) this.o.onError?.(e);
      }
      if (connected) this.o.onConnected?.(false);
      if (!signal.aborted) await new Promise((r) => setTimeout(r, this.o.retryMs ?? 1000));
    }
  }

  /** resolves with the next snapshot, or after `timeoutMs` without one (a plugin may register before its session) */
  next(timeoutMs = 1000): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiting = this.waiting.filter((w) => w !== done);
        resolve();
      }, timeoutMs);
      this.waiting.push(done);
    });
  }

  /** resolves once a snapshot at or after log position `index` has arrived (the service reads its own writes, ADR-0031) */
  async caughtUp(index: bigint, timeoutMs = 2000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.applied < index && Date.now() < deadline) await this.next(deadline - Date.now());
  }

  async certHash(session: number): Promise<string | null> {
    return this.snap?.users.find((u) => u.session === session)?.certHash || null;
  }

  async canWrite(session: number, channelId: number): Promise<boolean> {
    return !!this.snap?.users.find((u) => u.session === session)?.permissions?.writeGranted.includes(channelId);
  }

  /** a registered user's avatar, from the node's store (ADR-0041); null without one */
  async texture(userId: number): Promise<Uint8Array | null> {
    const res = await this.client.getTexture({ userId });
    return res.texture.length > 0 ? res.texture : null;
  }
}
