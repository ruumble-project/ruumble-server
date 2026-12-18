# Mumble tips

[← Setting up Ruumble](../operations.md)

Things about the voice server that matter when running Ruumble. The foundation is set with flags under `command:` in its Compose file; everything else is done with Mumble's own dialogs.

## Welcome message with a link

Plugins cannot show links in Mumble, but the server's welcome message can. Add the foundation's `-welcome` flag to its `command:`:

```yaml
    command:
      # … the other flags …
      - "-welcome=Welcome! <a href='http://192.168.1.10:64080'><b>Open the building (Ruumble)</b></a>"
```

Put the whole item in double quotes and the link in single quotes. It takes effect after `docker compose up -d`, which restarts the foundation.

## Order of floors and rooms

Top-level channels become floors, their subchannels rooms. The order comes from the channels' **Position** (in Mumble: edit channel → Position; lower numbers first, equal ones alphabetically). The first top-level channel is the ground floor. Floors with deeper nesting are shown locked in the elevator; floors with many rooms scroll sideways.

## Admins in Ruumble

Ruumble has no roles of its own: whoever has Mumble's **Write** permission on a channel is an admin there. The foundation evaluates it from its ACLs, the same way Murmur does. On a room it lets them delete others' posts on that board. On the root channel it makes them a building admin: every plant becomes a button (room, floor and building care; the building's plant stands beside the building in the building overview) and the lantern next to it opens the building maintenance; Write on a single room or floor does not open its plant.

Mumble's default ACL grants Write to the `admin` group, so adding a registered user to `admin` on the root channel (in Mumble: right-click the root channel → Edit → Groups) is usually enough. A change shows in Ruumble without pairing again.

The certificate hashes in the foundation's `-admins` file have every permission everywhere, Write included, and cannot be locked out by an ACL. Use them to set up the ACLs and groups, then manage the building through the groups ([setup](../operations.md#make-yourself-an-admin)).
