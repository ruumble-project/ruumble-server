/**
 * Status (B, ADR-0018): a short free text a person sets in Ruumble, e.g. "In a meeting until 2 pm", shown to everyone
 * at the person's avatar while their plugin is connected. The foundation keeps it (StatusService, site office ADR-0038):
 * by certificate hash, with the last texts used, the expiry, and forgetting people without a status after 90 days.
 * Everyone's current status comes with every snapshot of the Watch, and a new snapshot when one expires.
 * The Mumble comment cannot be used: the plugin API changes it only locally (docs/features.md, B).
 *
 *   GET    /api/status   { current, recent } of the asking person
 *   PUT    /api/status   { text, minutes } (minutes null: no expiry) → the same as GET
 *   DELETE /api/status   clear the own status → the same as GET
 */
import { Code, ConnectError, createClient, type Client, type Transport } from "@connectrpc/connect";
import type { FastifyInstance, FastifyReply } from "fastify";
import { StatusRequest, type StatusView, type UserStatus } from "@ruumble/protocol";
import { fail, RateLimiter, type Gate } from "./access.ts";
import { StatusService, type StatusView as FoundationView, type UserStatus as FoundationStatus } from "./gen/ruumble/foundation/v1/status_pb.js";

/** one line, single spaces: a status is shown in a tooltip and must not carry line breaks or control characters */
export function normalizeStatus(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
}

/** the person's statuses, kept by the foundation */
export interface Statuses {
  view(certHash: string): Promise<StatusView>;
  /** `minutes` null: no expiry */
  set(certHash: string, text: string, minutes: number | null): Promise<StatusView>;
  clear(certHash: string): Promise<StatusView>;
}

/** a foundation status as the protocol has it */
export function statusOf(s: FoundationStatus | undefined): UserStatus | null {
  return s ? { text: s.text, until: s.untilUnixMs === undefined ? null : Number(s.untilUnixMs) } : null;
}

const viewOf = (v: FoundationView | undefined): StatusView => ({ current: statusOf(v?.current), recent: [...(v?.recent ?? [])] });

/** StatusService on the node's socket */
export class FoundationStatuses implements Statuses {
  private readonly client: Client<typeof StatusService>;

  constructor(transport: Transport) {
    this.client = createClient(StatusService, transport);
  }

  async view(certHash: string): Promise<StatusView> {
    return viewOf((await this.client.getStatus({ actor: { certHash } })).view);
  }

  async set(certHash: string, text: string, minutes: number | null): Promise<StatusView> {
    return viewOf((await this.client.setStatus({ actor: { certHash }, text, minutes: minutes ?? undefined })).view);
  }

  async clear(certHash: string): Promise<StatusView> {
    return viewOf((await this.client.clearStatus({ actor: { certHash } })).view);
  }
}

export interface StatusRouteOptions {
  statuses: Statuses;
  /** who is asking (access.ts): paired is enough, Mumble need not be connected */
  gate: Gate;
  /** changes per person and minute */
  writesPerMinute?: number;
}

/** what the foundation refused as invalid is the client's mistake; anything else (unavailable, unreachable) is ours */
async function answer(reply: FastifyReply, call: () => Promise<StatusView>): Promise<StatusView | FastifyReply> {
  try {
    return await call();
  } catch (e) {
    if (e instanceof ConnectError && e.code === Code.InvalidArgument) return fail(reply, "invalid");
    throw e;
  }
}

export async function statusRoutes(app: FastifyInstance, o: StatusRouteOptions): Promise<void> {
  const writes = new RateLimiter(o.writesPerMinute ?? 20);

  app.get("/api/status", async (req, reply) => {
    const certHash = o.gate.certHash(req);
    if (!certHash) return fail(reply, "not-paired");
    return answer(reply, () => o.statuses.view(certHash));
  });

  app.put("/api/status", async (req, reply) => {
    const certHash = o.gate.certHash(req);
    if (!certHash) return fail(reply, "not-paired");
    const body = StatusRequest.safeParse(req.body);
    if (!body.success || !normalizeStatus(body.data.text)) return fail(reply, "invalid");
    if (writes.over(certHash)) return fail(reply, "rate-limited");
    return answer(reply, () => o.statuses.set(certHash, body.data.text, body.data.minutes));
  });

  app.delete("/api/status", async (req, reply) => {
    const certHash = o.gate.certHash(req);
    if (!certHash) return fail(reply, "not-paired");
    if (writes.over(certHash)) return fail(reply, "rate-limited");
    return answer(reply, () => o.statuses.clear(certHash));
  });
}
