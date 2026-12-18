<!--
  The "What's new" page of the next version, for users (#17). tools/release.sh turns it into <version>.md with the
  title, the date and the links to the other versions, and starts this file again.
  Plain, natural English, as a native product writer would put it: short sentences, no jargon, what the user can do or
  see now. Leave out polish users would not notice. Sections: New, Better, Fixed (leave out an empty one).
  Server and Ruumble Client are not told apart; a change that reaches the user only once the server is updated (the
  web UI and the service) gets the orange badge ![server update](https://img.shields.io/badge/-server%20update-e67e22): after the ### heading of a larger change, after
  a ## section heading when every line in it needs the server, else at the end of the line. A short ### heading per larger change, one line per
  small one. Small screenshots where they help: web/scripts/whats-new-shots.mjs writes them to images/next/.
-->

Changes marked ![server update](https://img.shields.io/badge/-server%20update-e67e22) reach you once the Ruumble server you use is updated.

## Better ![server update](https://img.shields.io/badge/-server%20update-e67e22)

### A server of our own

Ruumble now brings its own voice server instead of using Mumble's. You still talk through your Mumble client as before. The new server can run on several machines at once, so if one of them goes down, your Mumble client reconnects to another one by itself. It needs Mumble 1.5 or newer: if your Mumble is older, update it.

## Fixed

- Avatars you set in Mumble show in the building again, next to your name and in the floor plan. ![server update](https://img.shields.io/badge/-server%20update-e67e22)
