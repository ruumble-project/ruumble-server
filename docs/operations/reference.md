# Configuration reference

[← Setting up Ruumble](../operations.md)

All settings of the Ruumble service are environment variables of its container, under `environment:` in its Compose file. The foundation is set with flags, under `command:` ([below](#ruumble-foundation-flags)).

## Ruumble service

| Variable | Default | Meaning |
|---|---|---|
| `FOUNDATION_SOCKET` | `/run/ruumble/foundation.sock` | The foundation node's API socket (its `-api`). The container needs the socket's folder mounted and the group 65532 (`group_add`), see [the setup](../operations.md#ruumble-next-to-a-foundation-node-that-runs-on-its-own). |
| `ADDRESS_CHECK` | `warn` | `off` / `warn` / `enforce`: compare the network address of the plugin with the one Mumble sees for that user. The templates set `enforce`; behind a reverse proxy use `warn` ([HTTPS](https.md)). |
| `TRUST_PROXY` | `false` | Behind a reverse proxy: the proxy's address or CIDR range, comma-separated for several (e.g. `172.18.0.0/16`, the proxy's Docker network). Client address, protocol and host then come from `X-Forwarded-For`, `-Proto` and `-Host`, but only from there. `true` trusts every sender and logs a warning; it is only safe if nothing but the proxy reaches the port ([ADR-0017](../decisions/0017-threat-model-after-board-and-care.md)) |
| `PUBLIC_URL` | the address the plugin connected to | Base address for the pairing links the plugin opens. Only needed if the plugins reach Ruumble at a different address than the browsers should use, or behind a proxy that sends no `X-Forwarded-Proto`. |
| `PORT`, `HOST` | `64080`, `0.0.0.0` | Port and interface inside the container |
| `PREVIEW` | `false` | `true`: unpaired browsers see the building read-only |
| `CLIENT_RELEASE_CHECK` | `on` | `on` / `off`: ask GitHub every hour for the latest Ruumble Client release, so the web UI inside an older client says that a newer one is out |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |

**Set by the image**, not changed normally: `DATA_DIR` (`/data`), `WEB_DIST`, `PLUGIN_BUNDLE`, `PLUGIN_BUNDLE_DIR`, `BUILD_VERSION`. Since 0.50 the service keeps nothing of its own in `/data`: the files of older versions are taken over by the foundation once and renamed `*.imported` ([coming from Murmur](from-murmur.md#8-start-the-new-service)).

Retention, quota, the largest attachment and the tube mail bandwidth are no environment variables any more (`RETENTION_DAYS`, `BOARD_QUOTA_MB` and `TUBE_MAIL_MBIT` are gone): admins set them in the building maintenance.

## Ruumble Foundation flags

The flags an operator uses. `foundation -help` lists them all.

| Flag | Meaning |
|---|---|
| `-listen` | Address for Mumble clients (default `:64738`) |
| `-data` | Directory for the stored state: `store.db`, the board's files in `blobs/`, in a cluster Raft's `raft/`. Without it a node on its own keeps nothing. |
| `-api` | Unix socket for the Ruumble service, e.g. `/run/ruumble/foundation.sock`. Without it no API is served. |
| `-admins` | File of certificate hashes (one per line, as Mumble shows them) that have every permission everywhere |
| `-password-file` | File with the server password, asked only of people who are not registered (Murmur's `serverpassword`) |
| `-cert`, `-key` | TLS certificate and key for Mumble clients, in PEM. Looked at every minute: a renewed certificate is taken without a restart. Without them a node with `-data` makes a self-signed certificate once and keeps it in `<data>/tls/`. |
| `-name` | Name of the server, shown as the root channel's name (Murmur's `registerName`); empty: the stored name |
| `-welcome` | Welcome text shown to clients (Murmur's `welcometext`) |
| `-default-channel` | Channel id where people without a last channel arrive (Murmur's `defaultchannel`) |
| `-max-users` | Most people connected at once, to the whole cluster (Murmur's `users`); `0`: no limit |
| `-image-message-length` | Largest avatar in bytes (Murmur's `imagemessagelength`, default 131072); `0`: no limit |
| `-drain-notice` | Text message the node's clients get when it stops on purpose; empty: none |
| `-import-murmur` | Murmur 1.5 database to take over into an empty store, once ([coming from Murmur](from-murmur.md)) |
| `-import-textures` | Murmur 1.5 database whose avatars to take over, once, into a store without any |

**Clusters:** `-cluster` (the cluster file), `-node` (this node's number in it), `-node-cert` and `-node-key` (the node's key for the interconnect), `-mesh-listen` (UDP address of the interconnect) and `-seed` (take the store of a node that ran on its own into a fresh cluster). How to set up a cluster is in the [foundation's README](https://github.com/ruumble-project/ruumble-foundation#running).

## Compose templates

In [`deploy/compose/`](../../deploy/compose/README.md), also attached to every [release](https://github.com/ruumble-project/ruumble-server/releases/latest):

| File | For |
|---|---|
| `foundation-with-ruumble.docker-compose.yml` with `setup.sh` | A new setup: Ruumble Foundation and Ruumble together |
| `ruumble.docker-compose.yml` | Ruumble next to a foundation node that runs on its own (its own Compose file, a cluster node), with the HTTPS options as comments |

## Images

- `ghcr.io/ruumble-project/ruumble:<version>` (the service) and `ghcr.io/ruumble-project/ruumble-foundation:<version>` (the foundation), each for linux/amd64 and linux/arm64. Tags: the exact version, `<major>.<minor>` and `latest`.
- The service image contains the plugin for Linux x86_64 and Windows x64, offered for download on Ruumble's start page, also on arm64 servers.
- Both run as an unprivileged user. The foundation's user and group are 65532; its API socket is open to that group only.
- License: the service image is BSD-3-Clause, like Ruumble's code; third-party components are listed in [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
