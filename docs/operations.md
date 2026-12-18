# Setting up Ruumble

Ruumble has two parts on the server and one on the users' computers:

- **Ruumble Foundation** is the voice server. Mumble clients connect to it like to any Mumble server. It is written by the Ruumble project, speaks Mumble's protocol and keeps all stored data: channels, permissions, registered users, the boards and the paired browsers.
- **The Ruumble service** (one Docker container) runs next to it and serves the web UI. It talks to its foundation node over a Unix socket.
- **The plugin** is what users install in their Mumble client. It tells the service who they are and carries out moves, mute and deafen in their own client.

This page sets up both server parts. It takes about 10 minutes.

## Requirements

- **Docker with Compose** on the server.
- The users' computers can reach the server: port 64738 (TCP and UDP) for Mumble, port 64080 for the browser and the plugin.
- **Mumble clients 1.5 or newer.** The foundation refuses older ones. The plugin runs on **Linux** (x86_64) and **Windows** (x64); Ruumble Client is a Mumble client with Ruumble built in, for Linux.

## New setup

The foundation and Ruumble start together from one Compose file that needs no edits. In an empty folder:

```sh
curl -fsSLO https://raw.githubusercontent.com/ruumble-project/ruumble-server/main/deploy/compose/foundation-with-ruumble.docker-compose.yml
curl -fsSLO https://raw.githubusercontent.com/ruumble-project/ruumble-server/main/deploy/compose/setup.sh
sh setup.sh && docker compose up -d
```

`setup.sh` copies the template to `docker-compose.yml`, creates the folder `config/` with an empty admins file `config/admins.txt` and prints the next steps. The Compose file starts two containers:

- `ruumble-foundation` from `ghcr.io/ruumble-project/ruumble-foundation:0.1.1`, with Mumble's port 64738 published and its data in the volume `foundation-data`,
- `ruumble` from `ghcr.io/ruumble-project/ruumble:0.50.0`, with the web UI on port 64080. It reaches the foundation through the socket in the shared volume `foundation-run`.

### Make yourself an admin

A new foundation has Mumble's default permissions: everyone may enter and speak, the group `admin` on the root channel may do everything, and nobody is in it yet. The admins file names the people who have every permission everywhere, by the hash of their Mumble certificate:

1. Connect to the server with Mumble (port 64738) and accept its certificate once.
2. In Mumble, open the user information of yourself (right-click your name → User Information) and copy the **certificate hash**.
3. Put it into `config/admins.txt`, one hash per line, then:

   ```sh
   docker compose restart foundation
   ```

With every permission you can create channels, set permissions and register users with Mumble's own dialogs. For everyday care, put the people who look after the building into the `admin` group instead ([who is an admin in Ruumble](operations/mumble.md#admins-in-ruumble)).

Continue with [Tell the plugins where Ruumble is](#tell-the-plugins-where-ruumble-is).

## Coming from Murmur

A Murmur (Mumble server) 1.5 with its channels, permissions, registered users and avatars, and a Ruumble 0.43 or older that read it through Ice, move over to the foundation: see [Coming from Murmur](operations/from-murmur.md).

## Ruumble next to a foundation node that runs on its own

If the foundation runs from its own Compose file or as a cluster node, start Ruumble from [`deploy/compose/ruumble.docker-compose.yml`](../deploy/compose/ruumble.docker-compose.yml). The service needs two things to reach the node's socket:

- **The folder that holds the socket**, mounted at `/run/ruumble`. That is the folder of the node's `-api` flag (the template's `-api=/run/ruumble/foundation.sock`): a host folder or the node's named volume.
- **The group 65532**: the socket is readable and writable for the foundation's user and group only, so the service's container joins the group with `group_add`.

```yaml
services:
  ruumble:
    image: ghcr.io/ruumble-project/ruumble:0.50.0
    container_name: ruumble
    restart: unless-stopped
    group_add: ["65532"]
    environment:
      FOUNDATION_SOCKET: /run/ruumble/foundation.sock
      ADDRESS_CHECK: enforce
    volumes:
      - ruumble-data:/data
      - /opt/ruumble-foundation/run:/run/ruumble   # the folder of the node's foundation.sock
    ports: ["64080:64080"]

volumes:
  ruumble-data: { name: ruumble-data }
```

The template also has the HTTPS options as comments. Every foundation node that serves clients gets its own Ruumble service. All settings: [configuration reference](operations/reference.md).

## Tell the plugins where Ruumble is

The plugin finds the service through the description of the **root channel** (the top channel). In Mumble, edit it and add a line of its own, with your server's address:

```
ruumble: http://192.168.1.10:64080
```

The foundation sends the description to every client in full, so it may say more; keep the `ruumble:` line on a line of its own ([details](operations/troubleshooting.md#root-channel-description)).

## Check and invite users

```sh
curl http://192.168.1.10:64080/healthz      # → {"foundation":"ok",…}
```

The answer is `503` while the service cannot reach its foundation node, or while the node is outside the majority of its cluster. Then send users to `http://192.168.1.10:64080`. The page offers the plugin for download, and the [user guide](user-guide.md) explains the rest.

> **Plain HTTP belongs in a LAN or VPN.** The templates publish port 64080 on all network interfaces; on a server with a public address, bind it to the LAN or VPN address instead: `ports: ["192.168.1.10:64080:64080"]`. Ruumble may be reachable from the internet, but only through an HTTPS reverse proxy, and whoever exposes it is responsible for securing it: see [HTTPS → On the internet](operations/https.md#on-the-internet).

## More

| Page | Content |
|---|---|
| [Coming from Murmur](operations/from-murmur.md) | Move a Murmur server and an older Ruumble to the foundation: channels, users, certificate, boards, pairings |
| [HTTPS](operations/https.md) | Ruumble behind a reverse proxy with a certificate; needed for installing it as an app |
| [Backup and updates](operations/maintenance.md) | Back up the foundation's data, update, roll back, remove, build the image yourself |
| [Troubleshooting](operations/troubleshooting.md) | Typical problems with their log messages |
| [Mumble tips](operations/mumble.md) | Welcome message with a link, order of floors and rooms, who is an admin in Ruumble (care and maintenance) |
| [Configuration reference](operations/reference.md) | All settings of the Ruumble container and the foundation's flags |
