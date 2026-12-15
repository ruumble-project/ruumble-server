/**
 * What happened on a board, as the foundation's Watch reports it (site office ADR-0038): open boards of that room
 * reload, the learned ticket links are worked out again, and the people present get a line in their Mumble log for a
 * new post (AP11.4, when the building wants it) and for care (ADR-0014), in their language. Reported to every service,
 * so people connected through another node's service hear it too.
 */
import type { BuildingSettings, PostKind } from "@ruumble/protocol";
import type { Hub } from "../hub.ts";
import { BoardEvent_Kind, PostKind as FKind, type BoardEvent } from "../gen/ruumble/foundation/v1/board_pb.js";
import { notifyCare, notifyRoom } from "./notify.ts";

const KIND_OF: Record<number, PostKind> = { [FKind.TEXT]: "text", [FKind.CODE]: "code", [FKind.IMAGE]: "image", [FKind.FILE]: "file" };

export function boardEventHandler(hub: Pick<Hub, "boardChanged" | "pluginsIn">, board: { changed(): void; settings(): Promise<BuildingSettings> }): (e: BoardEvent) => Promise<void> {
  return async (e) => {
    board.changed();
    hub.boardChanged(e.channelId);
    const by = { name: e.by?.name ?? "", certHash: e.by?.certHash ?? "" };
    switch (e.kind) {
      case BoardEvent_Kind.POSTED:
        if ((await board.settings()).notifyNewPosts) {
          notifyRoom(hub, { channelId: e.channelId, kind: KIND_OF[e.postKind] ?? "text", ...(e.copiedFromRoom ? { copiedFrom: { roomName: e.copiedFromRoom } } : {}) }, by);
        }
        break;
      case BoardEvent_Kind.CLEARED:
        notifyCare(hub, e.channelId, by, { kind: "cleared" });
        break;
      case BoardEvent_Kind.PRUNED:
        notifyCare(hub, e.channelId, by, { kind: "pruned", days: e.days });
        break;
      case BoardEvent_Kind.MOVED:
        notifyCare(hub, e.channelId, by, { kind: "moved", posts: e.posts, from: e.fromRoom });
        break;
    }
  };
}
