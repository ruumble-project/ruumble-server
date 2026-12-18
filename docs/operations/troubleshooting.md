# Troubleshooting

[← Setting up Ruumble](../operations.md)

First look: `curl http://<address>:64080/healthz` should show `"foundation":"ok"`; the answer is `503` while the foundation is out of reach (`"lost"`) or outside the majority of its cluster (`"minority"`). `docker logs ruumble` shows the service's log, `docker logs ruumble-foundation` the foundation's.

| Symptom | Cause and fix |
|---|---|
| Log: `Foundation unreachable, retrying` with `EACCES` | The service may not open the socket: the container lacks the group 65532. Add `group_add: ["65532"]` to the Ruumble service and run `docker compose up -d`. |
| Log: `Foundation unreachable, retrying` with `ENOENT` or `ECONNREFUSED` | There is no socket where `FOUNDATION_SOCKET` points. Is the folder with the node's socket mounted at `/run/ruumble` (the same volume or host folder as the node's `-api`)? Does the node run, with `-api=/run/ruumble/foundation.sock`? `docker logs ruumble-foundation` shows whether it started. |
| `/healthz` shows `"foundation":"lost"` | The service lost the connection to its node, e.g. while the node restarts. It reconnects by itself; if it stays, see the two rows above. |
| `/healthz` shows `"foundation":"minority"` | The node is part of a cluster and sees no majority of it. Changes are refused and the node takes no Mumble clients until enough nodes are back. Check the other nodes and the interconnect between them. |
| Mumble refuses to connect: "Ruumble needs Mumble 1.5 or later" | The user's Mumble is older than 1.5. They update Mumble, or use Ruumble Client. |
| Mumble asks to accept the server's certificate after every restart | The node makes a new certificate at every start: it runs without `-data`, or its data directory is not kept (no volume). With `-data` on a volume it makes one once and keeps it in `<data>/tls/`; or give your own with `-cert` and `-key`. |
| Users see "not paired", no pairing link opens | Is the plugin installed **and enabled** in Mumble (Settings → Plugins)? Is the `ruumble:` line in the root channel description right, and can the user's computer reach that address? The Mumble log shows what the plugin is doing. |
| The plugin says "Hover once over the top channel …" | The root channel description is too long, see below. |
| Log: `Plugin address does not match Mumble's` | The plugin and Mumble see different network addresses for the user, typically behind a reverse proxy or NAT. Set `ADDRESS_CHECK: warn` ([HTTPS](https.md)). |
| Mumble log: `rejected by the service (already-connected)` | Another plugin connection of the same user is still open from a different address, e.g. after switching from Wi-Fi to VPN. It goes away by itself within about a minute. If it stays, someone else may be posing as this user: check "My keys" ([ADR-0017](../decisions/0017-threat-model-after-board-and-care.md)). |
| Log: `Request from a foreign origin turned away`; the web UI cannot post or save (403) | The page's address does not match the host the service sees. Behind a proxy that does not pass the original `Host`, set `PUBLIC_URL` to the address users open ([HTTPS](https.md)). |
| Board uploads fail with `413` | The reverse proxy limits the request size, see [HTTPS](https.md#steps), step 2. |
| Nobody can create channels or change permissions | Nobody has the permission yet: a new foundation's `admin` group is empty. Put your certificate hash into the `-admins` file and restart the foundation ([setup](../operations.md#make-yourself-an-admin)). |

`/healthz` also shows the connected clients per Mumble and plugin version (`clients`); `/api/version` shows the service version and the plugin version it offers.

## Root channel description

There is **one** plugin for all servers. It reads Ruumble's address from a line of its own in the root channel description that ends with `ruumble: <address>`, for example:

```
A few important settings for Ruumble:

- ruumble: http://192.168.1.10:64080
```

The foundation sends the whole description to every client as soon as they connect, however long it is (Murmur sent long ones only on request, which is why older Ruumble versions asked for under 128 characters). If the plugin does not find the address, check that the line stands on its own and starts with `ruumble:`; Mumble's editor wraps every line in formatting, which the plugin ignores.
