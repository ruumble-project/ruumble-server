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

## New

### Know where a received file went ![server update](https://img.shields.io/badge/-server%20update-e67e22)

When you accept a file by tube mail, Ruumble now tells you once it has arrived. In Ruumble Client the notice shows the folder it was saved in, and **Open folder** takes you straight there. In a browser it tells you the file is in your downloads. If a download breaks off, you see that too, and you can accept the file again.

## Better

### One sidebar for the board, the task board and Ruumble in a box ![server update](https://img.shields.io/badge/-server%20update-e67e22)

The board, the task board and Ruumble in a box now share one place beside the floor plan. While it is closed, three small icons sit at the end of the corridor and show what is waiting: new posts, open requests in your room, unread messages.

![The icons at the end of the corridor](images/next/sidebar-closed.png)

Click an icon to open it. The tabs then hang along the side of the page, so you can switch with one click. Click the tab in view, or the arrow above the tabs, to close it again. B, H and T work as before.

![The task board open, with its tabs beside it](images/next/sidebar-open.png)

- You only see what your room has: a room without a task board has no Tasks tab.
- If you move to another room with the task board open, it switches to that room's board.
- On the task board you now ask at the bottom, just like you post on the board. The extra options show up when you click into the field.
- Ruumble in a box uses the full height and no longer floats over your rooms. Its button in the top bar is gone.
- "Floating" in the board's View menu now applies to the whole sidebar, and the rooms underneath keep their size.

### A quiet cafeteria ![server update](https://img.shields.io/badge/-server%20update-e67e22)

The cafeteria is a place to take a break, so it has no sidebar. While you are there, no message pops up. Anything that arrives waits for you as unread.
