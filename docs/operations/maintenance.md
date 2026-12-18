# Backup and updates

[← Setting up Ruumble](../operations.md)

Since 0.50 all stored data lives in the foundation, in its Docker volume `foundation-data`: channels, permissions, registered users, avatars, the boards with their files, the building settings, the room equipment, the task boards, the paired browsers and the statuses. The Ruumble service keeps nothing of its own; its volume `ruumble-data` only holds the files of an older version, renamed `*.imported` after they were taken over.

## Back up

The simplest consistent copy: stop the foundation for a moment and copy its volume. Mumble clients are disconnected meanwhile and reconnect by themselves.

```sh
docker compose stop foundation
docker run --rm -v foundation-data:/d -v <backup-dir>:/b alpine tar czf /b/foundation-data-$(date +%Y%m%d-%H%M%S).tgz -C /d .
docker compose start foundation
```

The volume holds `store.db` (the database), `blobs/` (the board's files), `tls/` (the server's certificate, if it made its own) and, on a cluster node, `raft/`. In a cluster every node keeps the whole state: stopping one node to back it up leaves the others serving.

## Update

1. Back up (above).
2. Change the image tags in the Compose file, e.g. `ghcr.io/ruumble-project/ruumble:0.50.0` and `ghcr.io/ruumble-project/ruumble-foundation:0.1.1`. The versions and what changed: [releases](https://github.com/ruumble-project/ruumble-server/releases) and [CHANGELOG.md](../../CHANGELOG.md), which also lists anything to do when updating and the foundation version a service release needs; the foundation's own [releases](https://github.com/ruumble-project/ruumble-foundation/releases).
3. `docker compose up -d`

A restart of the foundation sends its clients a notice (`-drain-notice`) and disconnects them; Mumble reconnects within seconds. In a cluster, update one node after the other, and every node before anyone uses something new.

If the release notes mention a new plugin version, users download the plugin again from Ruumble's start page and install it over the old one.

### Watchtower

Watchtower can pull new images and restart the containers. Some notes:

- With `--label-enable`, Watchtower only updates containers with the label `com.centurylinklabs.watchtower.enable=true`: put it on both, `foundation` and `ruumble`, under `labels:`.
- With an exact tag such as `0.50.0`, Watchtower finds nothing new. With `<major>.<minor>` (`0.50`, `0.1`) it takes patch releases; with `latest` it also takes new minor versions, which may need steps from the changelog first.
- Watchtower restarts the foundation whenever its image changes, and with it the voice connections. Let it run at a quiet hour (`--schedule`).

## Roll back

Set the previous image tags, restore the backup from before the update, and start again. Restore the backup too, not only the tag: a newer foundation may have written data an older one cannot read.

```sh
docker compose down
docker run --rm -v foundation-data:/d -v <backup-dir>:/b alpine sh -c 'rm -rf /d/* && tar xzf /b/<backup>.tgz -C /d'
docker compose up -d
```

## Remove Ruumble

**Only the web UI**, keeping the voice server: remove the `ruumble` service from the Compose file (or `docker compose rm -sf ruumble`). The foundation keeps serving Mumble clients, and the boards stay in its store.

**Everything:**

```sh
cd <folder of the Compose file> && docker compose down
docker volume rm foundation-data foundation-run ruumble-data
```

This deletes the voice server's data too: channels, users, boards and pairings.

## The board's storage

- **Where:** in the foundation's store (`store.db`) and its files under `blobs/` in `foundation-data`. Identical files are stored only once. In a cluster every node that serves clients keeps every file.
- **Limits** (defaults, see Settings below): files up to 10 MB each; posts are kept for 365 days (1 to 3650); attachments may use 2048 MB (at least 10) in total, and when that is full the oldest posts with attachments are deleted. Posts of deleted channels are kept for 7 days. Cleanup runs hourly.
- **Usage:** building care (the plant beside the building in the building overview, for building admins) shows storage per floor; `curl http://<address>:64080/healthz` shows `"board":{"usedMB":…,"quotaMB":…}`.
- **Care:** Mumble admins delete old posts, clear or export a board, move a board to a recreated room and remove the data of deleted rooms and floors from the plants in the web UI ([ADR-0014](../decisions/0014-care-of-the-stored-data.md)).
- **Paired browsers:** everyone sees their own under "My keys" in the user menu; admins see and revoke everyone's in the building maintenance ([ADR-0015](../decisions/0015-key-cabinet.md)).
- **Settings:** retention, quota, largest attachment, how long data of deleted rooms is kept, the Mumble notice for new posts and the tube mail bandwidth are changed by admins in the building maintenance (the wrench at the entrance). The values are stored by the foundation and are part of its backup ([ADR-0016](../decisions/0016-building-maintenance.md)).

## Building the image yourself

Instead of the published image, in a clone of the repository:

```sh
docker build -f deploy/Dockerfile -t ruumble:<version> .
docker save ruumble:<version> | gzip | ssh <server> 'gunzip | docker load'
```

and set `image: ruumble:<version>` in the Compose file. The foundation's image is built the same way from its own repository ([ruumble-foundation](https://github.com/ruumble-project/ruumble-foundation)).
