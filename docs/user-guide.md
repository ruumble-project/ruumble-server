# User guide

Ruumble shows your Mumble server as an office building in the browser. You see who sits where, switch channels with a click and can pin things to the board in every room. You still talk through your normal Mumble client.

## Requirements

- **Linux** or **Windows** (64-bit) with the Mumble client **1.4 or newer** (Linux: from your distribution's package manager; Windows: from mumble.info). The same plugin file works on both. The plugin is not available for macOS.
- A Mumble server that has Ruumble set up. You can tell by a line `ruumble: …` in the description of the top channel, or by a link in the welcome message when you connect.
- A current browser (Firefox, Chrome, Edge).

## Setup (once)

### 1. Download the plugin

Open the address of the Ruumble service in your browser and download the plugin there (`…/download`; the file is called `ruumble-<version>.mumble_plugin`, currently version 0.5.x). The address is in the description of the top channel, for example `ruumble: http://192.0.2.10:64080`, or you get it from the server operator.

### 2. Install the plugin in Mumble

| Mumble in German | Mumble in English |
|---|---|
| **Konfigurieren → Einstellungen → Plugins** | **Configure → Settings → Plugins** |
| Button **„Installiere Plugin …“**, choose the file, confirm with **„Ja“** | Button **"Install plugin…"**, choose the file, confirm with **"Yes"** |
| In the list, tick the box in column **„Aktivieren“** next to **Ruumble**, then **OK** | In the list, tick the box in column **"Enable"** next to **Ruumble**, then **OK** |

### 3. Connect and pair

Connect to the server as usual. The first time, the plugin opens your browser with a **pairing link**. This tells Ruumble that this browser belongs to your Mumble. After that, just open Ruumble at the service's address; the browser stays paired.

**Another browser, profile or web app** (or the link did not work): open Ruumble there and click **Pair this browser**. Your Mumble log shows a 6-digit code, e.g. "Ruumble: Pairing code for a browser: 482 913"; type it in and click **Pair**. Mumble with the plugin must be connected on the same computer. The code is valid for 5 minutes.

If the Mumble log says "Hover once over the top channel …", the channel description is too long to be sent automatically. Hovering over the top channel once is enough; then the plugin connects.

### 4. Install as an app (optional)

With an HTTPS address (`https://…`), Chrome, Edge, Chromium, Brave and Vivaldi can install Ruumble as an app: open Ruumble and click the install icon at the right end of the address bar (or menu → **Install Ruumble**). Ruumble then runs in its own window without tabs, with its own entry in the taskbar and the app menu. The app uses the browser's pairing, so there is nothing to pair again. Tools that create web apps with their own browser profile (e.g. Linux Mint's "Web Apps") start unpaired; pair them once with a code (step 3).

Links from Mumble (welcome message, pairing link) open in your default browser. Chrome can hand them to the installed app instead: turn on **Open supported links** in the app settings (in the app window: menu → **App info** → **Settings**). Where the browser does not support that, simply start Ruumble from the app menu. Firefox cannot install web apps on Linux.

## Using Ruumble

- **Top bar:** on the left the floor sign with the current floor and the number of people on it. Click it to open the **elevator**: one button per floor with its head count, the entrance below the ground floor, and next to "Elevator" how many people are online on the server. Locked floors (nested too deeply) are greyed out; for those, use the classic channel view in Mumble. In the middle the sign of the room you are in; when you look at another floor, it takes you back.
- **Sidebar:** the board, the task board and Ruumble in a box share one place beside the floor plan. While it is closed, a small toolbar at the end of the corridor shows **Board**, **Tasks** and **Ruumble in a Box** as icons (hover for the name) and counts what waits on each (new posts, open requests in your room, unread messages). Click an icon to open the sidebar; its tabs then hang along the side of the page, and the tab in view or the arrow above the tabs closes it again. If you change rooms with the task board open, it switches to the new room's board. **B**, **H** and **T** do the same. "Tasks" is only there when your room has a task board. The cafeteria is a quiet room: there is no sidebar there, and messages that arrive wait as unread until you leave.
- **Ruumble in a box** (the "Box" tab, or **T** for "talk"): what is said. Inside Ruumble Client its first tab (only an icon) is your room: Mumble's log with the channel chat; search it, show only messages or only notices, and a "New" line marks where the unread messages start. After it comes one tab per person you have a quiet word with. In Ruumble Client, Mumble's functions are at the bottom of the elevator: **City Map** (enter another building), configuration (Ctrl+,), room acoustics, all Mumble functions (F10) and **Leave**.
- **Rooms and corridor:** double-clicking a room or the corridor moves you to that channel (with the keyboard: Tab to it, then Enter or Space). A single click does nothing, so a stray click never moves you. Your room is light blue, your avatar has a yellow ring.
- **Icons on people:** a small plug means the person uses Mumble without Ruumble (no plugin connected); muted, deafened, "quiet" (has not talked for 15 minutes), "away" (deafened and quiet for 5 minutes). An ear on a room means someone is listening in: they also stand in the room as a pale guest with a dashed ring and an ear, after the people who are really there, and the room's door stands open. A small ear on someone's avatar means they are listening in on another room; its tooltip names it.
- **Listening in** (Ruumble Client): click the door of another room on your floor to listen without going in. The door opens a little further, the room gets a soft glow from the door and you hear it quietly; click the small speaker beside it to change the volume, click the door again to stop. The ear tab at "You are here" lists every room you listen to. Changing the floor ends it. Entering the room ends it too, but only while you are inside: when you leave the room again for another one on the floor, you listen in again. Closed rooms cannot be listened to. "● Recording" means the room is being recorded.
- **Building overview:** click "N online" in the head of the elevator, or press **M** (map): the whole building as a cross-section, next to it the directory board with everyone, their room and status. Type a name and press Enter to go to that person; double-click a group of people or a person to move to their room.
- **Status:** the small tag at the avatar of your name badge (top right), a click on your own avatar in the floor plan, "My status …" in the user menu or the key **S** sets a short status, such as "In a meeting until 2 pm". Everyone in Ruumble sees it as a small tag at your avatar; hover it to read the text. It expires after 2 hours unless you choose another time or "never", and you can clear it any time. The texts you used last are listed below for a quick choice.
- **A quiet word:** private messages to someone else who uses Ruumble, wherever they are in the building. Hover a person and choose "Have a quiet word", or press **T** on a person in the directory board. The conversation opens as a tab in Ruumble in a box and shows where they are right now, with "Go there"; the door button invites them to your room ("Come over!"), and a message can get the board's quick reactions. Texts also appear in the other person's Mumble log. Your browser keeps a conversation for 24 hours after its last message; "Forget history" (eraser) removes it at once. **T** opens and closes the box, comma and full stop switch tabs, Escape closes it.
- **Tube mail:** hand a file to others who use Ruumble. Hover a person and choose "Send a file", drop a file on a person or on a room (everyone with Ruumble in it), or open the tube mail panel (the file with an arrow in the top bar) and choose "Send a file …". Pick the people (a room picks everyone with Ruumble in it), add a note, send. They see who sends what and accept or decline; accepting downloads the file, and a notice says when it has arrived: in Ruumble Client with the folder it was saved in and **Open folder**, in a browser that it is in your downloads. Nothing is stored on the server: the file goes straight from your browser, so **keep your Ruumble tab open** until everyone has it. The panel shows who has received it and lets you withdraw it. Up to 500 MB.
- **Right in the top bar:** tube mail (a parcel, with the number of parcels waiting for you), and as a pair mute microphone and deafen; your name badge with your status tag opens the user menu with "Go to my floor", the language switch, dark mode and the versions of the Ruumble server and, inside Ruumble Client, of the client. If the Mumble server does not show who is listening in (Mumble server 1.5), Ruumble shows only who listens in through Ruumble Client, and the user menu says "Listening in with plain Mumble is not shown".

### How you transmit (Ruumble Client)

Inside Ruumble Client a small tab next to the microphone opens **How you transmit**: voice activation, push to talk or always on. These are Mumble's own settings, so a change here also shows in Mumble's audio settings, and the other way round.

- **Push to talk:** the microphone becomes your talk button. Hold it to talk, let go to go quiet; double-click to keep the mic open, click again to close it. While you transmit, the button turns blue, the level rises inside it and the line under the top bar lights up. Mute moves into the menu ("Muted: the key does not transmit"); choosing push to talk unmutes you.
- **Talk key:** the first time you choose push to talk, Ruumble asks for a key; Right Ctrl is suggested. Press any key or mouse button (side buttons work well) and confirm with the mouse. The key is Mumble's push-to-talk shortcut, so it also appears in Mumble's settings under Shortcuts. Change it any time in the menu.
- **Where the key works:** on an X11 desktop (for example Linux Mint with Cinnamon) the key works everywhere, even while another window is in front. On a Wayland desktop Ruumble Client cannot see keys pressed in other windows: the key works only while Ruumble Client is in front, and the menu says so. Holding the microphone with the mouse always works.
- **Pick a quiet key:** the program in front receives the key as well. A letter, Space or Enter would be typed while you talk, and Left Ctrl starts every Ctrl shortcut. Right Ctrl, Pause or a mouse side button do nothing on their own.
- The menu also switches Mumble's "press twice quickly to keep the mic open" (a single press closes it again) and a short click when you press and release, and shows your microphone level.

### Keyboard and tab

**B** shows and hides the board, **H** shows and hides the task board of the room you are in, **M** opens the building overview, **S** your status, **T** Ruumble in a box (comma and full stop: its tabs); **?** lists them (also in the user menu, "Keyboard shortcuts"). The browser tab is named after the room you are in, e.g. "Let's talk · Ruumble".

### Language

The web UI is in German if your browser prefers German, otherwise in English. You can switch it in the user menu (your name, top right); the browser remembers your choice.

The plugin's messages in the Mumble log follow the system language (Linux: `LC_ALL`, then `LC_MESSAGES`, then `LANG`; Windows: the display language): German for German, English for everything else.

### Dark mode

The web UI is dark if your system uses a dark appearance, otherwise light, and follows it when it changes. "Dark mode" in the user menu switches it; the browser remembers your choice, and from then on the system setting no longer applies.

### Board

- The **cork board with two notes next to your room's name**, at its door on the corridor side, shows and hides the board, as does the **B** key (not while you are typing). Boards exist only in rooms, not in the corridor or the entrance.
- The board sits in the sidebar **beside the floor plan** and makes the rooms narrower. With **View** in its header (the sliders next to the arrow) the whole sidebar **floats** over the floor plan instead ("Floating" instead of "Integrated"): on the left or right, wherever your own room stays fully visible, with its tabs in the outer wall on that side, and it changes sides when you move.
- Also under **View**: **compact** posts, one line each with the avatar, the message and its reactions. Images, files and code become small placeholders; click one to open the post. Point at a post: the bar with its actions names the author and the time. The browser remembers both choices.
- Everyone **who is currently in the room** can see and edit it. The author and Mumble admins can delete posts.
- **Text** with Markdown (`**bold**`, lists, links), **code** via the `<>` icon (Ruumble suggests this itself when you paste source code), **images and files** (up to 10 MB unless your admins changed it) via the paper clip, with Ctrl+V or by dragging them in.
- Send with the paper plane or **Ctrl+Enter**. The others in the room see a short notice in the Mumble log.
- **Task lists** (checklists): a text whose lines after an optional introduction are all tasks (`- [ ] Task` or `- [] Task`, `- [x] Done`) becomes a list that everyone in the room can tick. The card shows the progress, e.g. "2/5".
- **Actions** appear at the bottom right of a post when you point at it (or reach it with the keyboard): open, react, copy or download, and "…". The post is lightly highlighted meanwhile, so you see exactly which one they apply to. Several posts by the same person in a row share one name line; the time of each is shown with its actions.
- **Reactions**: the smiley with the plus in a post's actions; the summary at the top right of the card shows who reacted.
- **Keep on top**: point at a post and click the small dot on its top edge (it turns into a pin), adjust the title and press Enter. The post then sits in a slim row above the list, e.g. the checklist of the day; a click unfolds it. There is one per room; keeping another post on top replaces it.
- **Copy to another room**: "…" under a post → **Copy to room …** → choose the room, e.g. to take the final SQL from a meeting room back to your team room. You do not have to be there; any room you may enter in Mumble is offered. The copy is your post there and says where it came from ("from “Meeting”, by Ben"); the people in that room get the usual notice in the Mumble log. Ticks in a task list are copied, reactions are not.
- **Links** show a short form, e.g. "PR #13 · ruumble" or "TAG-1366" instead of the long URL; the full address is in the tooltip. Links in code and logs are clickable too, and the card lists them below the code.
- **Ticket keys** such as `TAG-1366` become links to Jira by themselves, once anyone on the server has posted a full link to an issue of that project (e.g. `https://jira.example.com/browse/TAG-1`). Nothing needs to be set up.
- **Search and filter** in the header of the board.
- Posts are kept for one year (unless your admin set something else).
- The **plant** in a room, at the end of the corridor and beside the building in the building overview is for building admins (Mumble's Write permission on the root channel): it opens room, floor or building care, e.g. to delete old posts, clear or export a board (room), see all rooms or move a board to a recreated room (floor), or check the storage and reset a wrong ticket link (building). For everyone else it is just a plant.
- **My keys** in the menu behind your name badge lists your paired browsers ("keys"). Revoke one you no longer use or have lost; that browser then has to be paired again.
- Admins also find a **lantern** on the other side of the building in the building overview: the building maintenance with settings such as how long posts are kept and the largest file, and everyone's keys.

### Task board

- Rooms and corridors can have a **task board**: a whiteboard on a stand in the door strip, between the room's name and the board notes. Someone with Mumble's Write permission switches it on in **Set up room** (or **Set up floor** for the corridor) under **Equipment**, in Ruumble Client. The same tab switches the binders with the room description off.
- A **flag** means requests are waiting, and the orange cards on the board show how many. The flag is **red** while a request is less than 2 hours old and **green** after that; once one has waited longer than the room's time (30 minutes unless set otherwise) the flag waves. Click the board, or press **H** in your own room, to open it beside the floor plan, in the place of the board.
- **Ask for help:** whoever is in the room writes what they need in one line and clicks **Ask**. Optional: **until** a time, **quick call**, **have a look**. Type `@` and a name to ask a particular person; they get a line in their Mumble log wherever they are, and everyone else may still help.
- **Help:** anyone who may enter the room clicks **I'll help** on a card; one helper per request. The helper gets **Go to …** and **Quiet word** to reach the asker. Others with the same problem click **+1**.
- **Finish:** asker or helper click **Done**, the asker can also choose **Solved it**. Anyone involved (asker, helper, +1) can **Reopen** a done request. The asker can **Say thanks** with a card: one of eight pictures and a line of their own, or the dice for an idea.
- Every change shows as a **plaque** on the room's outer wall, for everyone who may enter, and as a line in the Mumble log. Coming into a room with open requests shows one for you. Avatars show a small **hand** for someone who asks for help and **footprints** for someone helping.
- Done requests disappear after the time set for the room (7 days unless set otherwise). Room care shows how many requests a board holds and can clear them.

### Lobby and cafeteria

- The **lobby** is Mumble's root channel, at the bottom of the elevator below the floors. Everyone in it sits in its **cafeteria** at the top right: on the sofas, at the round table or at the counter, one seat each.
- As soon as someone is in the cafeteria, the **lights come on**. From every floor you see the light falling out of its door and window, and a **chalkboard sign** next to the tube mail button with the number of people there. Point at it to see who is there; click it to go there. Empty, the sign stays pale and still takes you there.
- In the cafeteria, the same sign shows an arrow: a click takes you back to the room you came from.
- The rest of the lobby has a **wall clock** with the weekday and date, and a **reception desk**: its bell opens Ruumble's website, the **BUG** sign in front of it opens a bug report there, the **IDEA** sign a feature request. In a narrow window the desk, and then the clock, make way.

## Questions and problems

| Problem | Solution |
|---|---|
| "This device is not paired yet." | The browser does not know you yet. Start Mumble with the plugin enabled and connect, then click **Pair this browser** and enter the code from the Mumble log. |
| Pair **another browser**, profile or web app | Open Ruumble there, click **Pair this browser** and enter the code from the Mumble log (step 3). |
| "Mumble is not connected." | Mumble is not running, not connected to the server, or the plugin is not enabled (step 2). |
| The plugin cannot find the service | Check the Mumble log (lines starting with "Ruumble:"). It names the address the plugin connects to and, if that fails, the reason (e.g. a certificate that does not match the domain). You can set the address in `plugin.json` (see below) with `"bridgeUrl": "http://…"`. |
| Double-clicking a room does nothing | You lack the Mumble permission to enter that channel; Ruumble then shows a notice. |
| Update the plugin | Download the new file and install it as in step 2 (overwrite the existing one). |

### Plugin settings

Linux: `~/.config/ruumble/plugin.json` (or `$XDG_CONFIG_HOME/ruumble/plugin.json`). Windows: `%APPDATA%\ruumble\plugin.json`.

| Field | Meaning |
|---|---|
| `bridgeUrl` | Fixed address of the service, instead of reading it from the channel description |
| `autoOpen` | `false`: do not open the pairing link in the browser automatically |
| `pairedWith` | Services this computer is already paired with (managed by the plugin) |
