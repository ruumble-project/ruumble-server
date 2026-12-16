import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { PairingService, type ImportKeysRequest } from "../src/gen/ruumble/foundation/v1/pairing_pb.js";
import { FoundationKeys, importTokenFile } from "../src/pairing.ts";

const A = "a".repeat(40);
const H1 = "1".repeat(64), H2 = "2".repeat(64);

describe("tokens.json into the foundation (ADR-0038)", () => {
  it("every key with its addresses, keys from before ADR-0017 never told; the file is renamed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "keys-"));
    const file = join(dir, "tokens.json");
    writeFileSync(file, JSON.stringify({
      [H1]: { certHash: A, name: "Anna", created: "2026-10-01T10:00:00.000Z" },
      [H2]: { certHash: A, name: "Anna", created: "2026-11-01T10:00:00.000Z", device: "Firefox on Linux", lastUsed: "2026-12-01T10:00:00.000Z", noticed: ["10.0.0.7"] },
    }));
    let got: ImportKeysRequest | null = null;
    const transport = createRouterTransport(({ service }) => service(PairingService, { importKeys: (req) => ((got = req), { imported: req.keys.length }) }));
    expect(await importTokenFile(file, transport)).toBe(2);
    expect(got!.keys.map((k) => [k.key!.tokenSha256, Number(k.key!.createdUnixMs), k.key!.device, Number(k.key!.lastUsedUnixMs), k.noticed, k.neverNotice])).toEqual([
      [H1, Date.parse("2026-10-01T10:00:00.000Z"), "", 0, [], true],
      [H2, Date.parse("2026-11-01T10:00:00.000Z"), "Firefox on Linux", Date.parse("2026-12-01T10:00:00.000Z"), ["10.0.0.7"], false],
    ]);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(`${file}.imported`)).toBe(true);
    expect(await importTokenFile(file, transport)).toBeNull();
  });

  it("keys stored already: renamed anyway, 0 taken over", async () => {
    const dir = mkdtempSync(join(tmpdir(), "keys-"));
    const file = join(dir, "tokens.json");
    writeFileSync(file, "{}");
    const transport = createRouterTransport(({ service }) => service(PairingService, { importKeys: () => { throw new ConnectError("stored", Code.FailedPrecondition); } }));
    expect(await importTokenFile(file, transport)).toBe(0);
    expect(existsSync(`${file}.imported`)).toBe(true);
  });
});

describe("FoundationKeys", () => {
  it("issue waits for the snapshot with the key; revoke refusals become not-found and forbidden", async () => {
    const waited: bigint[] = [];
    const transport = createRouterTransport(({ service }) => service(PairingService, {
      issueKey: () => ({ position: { appliedIndex: 41n } }),
      revokeKey: (req) => {
        if (req.key.case === "id" && req.key.value === "nope") throw new ConnectError("no", Code.NotFound);
        if (req.key.case === "id" && req.actor?.session === 0) throw new ConnectError("no", Code.PermissionDenied);
        return { position: { appliedIndex: 42n }, key: { tokenSha256: H1, certHash: A } };
      },
    }));
    const keys = new FoundationKeys({ transport, keys: () => [], caughtUp: async (i) => void waited.push(i) });
    await keys.issue({ tokenSha256: H1, certHash: A, name: "Anna", device: "" });
    expect(await keys.revoke({ id: "nope", actor: { certHash: A, session: 7 } })).toBe("not-found");
    expect(await keys.revoke({ id: "1111111111111111", actor: { certHash: "b".repeat(40), session: 0 } })).toBe("forbidden");
    expect(await keys.revoke({ tokenSha256: H1 })).toMatchObject({ certHash: A });
    expect(waited).toEqual([41n, 42n]);
  });
});
