<script lang="ts">
  import Ear from "@lucide/svelte/icons/ear";
  import Lock from "@lucide/svelte/icons/lock";
  import Users from "@lucide/svelte/icons/users";
  import VolumeX from "@lucide/svelte/icons/volume-x";
  import { onActivateKey } from "./activate.ts";
  import { carriesPerson, contextMenu, droppedSession, getDeskAdmin } from "../desk/admin.ts";
  import { canNudge, canChat, countText, fitPeople, type Room, type Space, type UserView } from "../model/building.ts";
  import Avatar from "./Avatar.svelte";
  import BoardNotes from "./board/BoardNotes.svelte";
  import DescriptionPopover from "./DescriptionPopover.svelte";
  import PersonCard from "./PersonCard.svelte";
  import PaintBucket from "./PaintBucket.svelte";
  import Plant from "./Plant.svelte";
  import ListenDoor from "./listen/ListenDoor.svelte";
  import RoomNotice from "./taskboard/RoomNotice.svelte";
  import TaskBoardGraphic from "./taskboard/TaskBoardGraphic.svelte";
  import { boardLabel as taskBoardLabel, boardLook, flagIsNew } from "../taskboard/model.ts";
  import type { RoomNotice as RoomNoticeData } from "../taskboard/state.svelte.ts";
  import type { ListenView } from "../state.svelte.ts";
  import { t } from "../i18n/index.svelte.ts";
  import { SHORTCUT_KEYS } from "../shortcuts.ts";

  let {
    space,
    variant,
    row = "top",
    title,
    subtitle,
    pending = false,
    readonly = false,
    talking,
    onjoin,
    boardOpen = false,
    boardUnseen = 0,
    ontoggleboard,
    ontend,
    onfurnish,
    onnudge,
    onchat,
    onparcel,
    ondropfile,
    onself,
    listen,
    ontogglelisten,
    onlistenvolume,
    taskboardOpen = false,
    ontaskboard,
    notice,
    onnoticeexpire,
  }: {
    space: Space | Room;
    variant: "room" | "corridor" | "open";
    row?: "top" | "bottom";
    /** display name, e.g. "Corridor" instead of the channel name */
    title: string;
    /** line below the title; default: occupancy */
    subtitle?: string;
    pending?: boolean;
    /** preview without own user: nothing can be entered */
    readonly?: boolean;
    talking: Record<number, boolean>;
    onjoin: (channelId: number) => void;
    /** board sidebar open (for the toggle in the user's own room, ADR-0011) */
    boardOpen?: boolean;
    /** posts by others not seen yet in this room: an extra note on the closed toggle */
    boardUnseen?: number;
    ontoggleboard?: () => void;
    /** open the care dialog of this room or floor (plant, ADR-0014) */
    ontend?: () => void;
    /** open the room setup (paint bucket, Ruumble Client only): given wherever the room setup exists at all */
    onfurnish?: () => void;
    /** nudge a deafened person in the own room (ADR-0020) */
    onnudge?: (user: UserView) => void;
    /** send someone else who uses Ruumble direct chat (ADR-0021) */
    onchat?: (user: UserView) => void;
    /** send someone else who uses Ruumble a file by tube mail (ADR-0022) */
    onparcel?: (user: UserView) => void;
    /** a file dropped here: tube mail to these people (the one under the pointer, else everyone with Ruumble here, ADR-0022) */
    ondropfile?: (file: File, people: string[]) => void;
    /** a click on the own avatar: change the own status (ADR-0018) */
    onself?: () => void;
    /** the door for listening in (#19): state, and whether it is a button */
    listen?: ListenView;
    ontogglelisten?: () => void;
    onlistenvolume?: (db: number) => void;
    /** the sidebar of this space's task board is open (#29) */
    taskboardOpen?: boolean;
    ontaskboard?: () => void;
    /** the plaque on the outer wall (#29) */
    notice?: { current: RoomNoticeData; waiting: RoomNoticeData[] };
    onnoticeexpire?: (key: number) => void;
  } = $props();

  // the own avatar answers a single click (the room itself only a double click)
  function clickSelf(e: MouseEvent): void {
    const anchor = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-session]");
    if (!onself || readonly || !anchor || !space.users.some((u) => u.isSelf && u.session === Number(anchor.dataset.session))) return;
    e.stopPropagation();
    onself();
  }

  // tube mail: a file dragged over a space with someone to send to lights it up, or the person under the pointer;
  // dropped, it opens the send dialog with them chosen
  const recipients = $derived(ondropfile && !readonly ? space.users.filter((u) => canChat(u, true)) : []);
  let dropping = $state(false);
  /** the person under the pointer while a file is dragged over them */
  let dropSession = $state<number | null>(null);
  const carriesFile = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  function personAt(e: DragEvent): UserView | undefined {
    const anchor = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-session]");
    return anchor ? recipients.find((u) => u.session === Number(anchor.dataset.session)) : undefined;
  }
  // Ruumble Client: right click opens Mumble's menu for this channel or the person under the pointer; a person dragged
  // here is moved into this channel (lib/desk/admin.ts)
  const admin = getDeskAdmin();
  const movable = $derived(!!admin?.available && !readonly);
  let movingIn = $state(false);
  function dragOver(e: DragEvent): void {
    if (movable && carriesPerson(e)) {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      movingIn = true;
      return;
    }
    if (!recipients.length || !carriesFile(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    dropping = true;
    dropSession = personAt(e)?.session ?? null;
  }
  function dragLeave(): void {
    movingIn = false;
    dropping = false;
    dropSession = null;
  }
  function dropFile(e: DragEvent): void {
    if (movable && carriesPerson(e)) {
      e.preventDefault();
      movingIn = false;
      const session = droppedSession(e);
      if (session !== null) admin!.moveUser(session, space.channelId);
      return;
    }
    const file = e.dataTransfer?.files[0];
    const one = personAt(e);
    dragLeave();
    if (!recipients.length || !file) return;
    e.preventDefault();
    ondropfile!(file, (one ? [one] : recipients).map((u) => u.person!));
  }


  const room = $derived("grow" in space ? space : null);
  // board graphic in every room: in the user's own room it is the toggle for the sidebar, elsewhere only a sign
  const boardToggle = $derived(!!room && space.isSelf && !readonly && !!ontoggleboard);
  const boardSign = $derived(!!room && !boardToggle);
  /** the graphic takes its room's width wherever it stands (toggle or sign) */
  const boardShown = $derived(boardToggle || boardSign);
  const boardFresh = $derived(!boardOpen && boardUnseen > 0);
  const boardLabel = $derived(boardOpen ? t().board.hide : boardFresh ? t().board.showUnseen(boardUnseen) : t().board.show);
  const disabled = $derived((space.locked && !space.isSelf) || readonly);
  // the plant: a button in full colour for whoever may tend the stored data here, pale decoration for everyone else
  const tendable = $derived(space.canTend && !readonly && !!ontend);
  const tendLabel = $derived(variant === "room" ? t().care.roomPlant(space.name) : t().care.floorPlant(space.name));
  // the paint bucket next to the plant: room setup for whoever may set this room up. Its place is kept in every room
  // wherever the room setup exists (the door moves right by DOOR_SHIFT), so all doors of a floor stay in one line
  const furnishPlace = $derived(variant === "room" && !readonly && !!onfurnish);
  const furnishable = $derived(furnishPlace && space.canTend);
  const furnishLabel = $derived(t().roomEdit.bucket(space.name));
  const DOOR_SHIFT = 36;
  const doorShift = $derived(furnishPlace ? DOOR_SHIFT : 0);
  const ariaLabel = $derived.by(() => {
    const s = t().space;
    const name = variant === "corridor" ? s.corridorName(space.name) : space.name;
    return name + (space.isSelf ? s.here : readonly ? "" : disabled ? s.noAccess : pending ? s.entering : s.enter);
  });

  // rooms: as many people as fit into their area, the rest behind a "+n" tile (design "Grundriss: Flurseite")
  let peopleWidth = $state(0);
  let peopleHeight = $state(0);
  /** the board toggle sits left of the door plate */
  let plateWidth = $state(0);
  // the description from Mumble behind the binders: in a room left of the board (or of the door plate), in the
  // corridor left of the plant, in an open floor top right
  const descriptionName = $derived(variant === "corridor" ? t().space.corridorName(space.name) : space.name);
  const BOARD_TOGGLE_WIDTH = 48;
  const BINDERS_WIDTH = 34;
  // the task board (#29): between the door plate and the board notes, for everyone who may enter
  // the button is 52 px wide (with room for the flag), the board itself starts 50 px from its right edge; 62 leaves
  // 16 px between the board and the cork board beside it
  const TASKBOARD_WIDTH = 62;
  const taskboard = $derived(space.taskboard && !readonly ? space.taskboard : null);
  let now = $state(Date.now());
  $effect(() => {
    if (!taskboard || taskboard.open === 0) return;
    const timer = setInterval(() => (now = Date.now()), 30_000); // the flag starts waving after a while
    return () => clearInterval(timer);
  });
  const look = $derived(taskboard ? boardLook(taskboard, taskboard.waveMinutes, now) : "empty");
  const taskboardText = $derived(taskboard ? taskBoardLabel(space.name, taskboard, now) : "");
  const taskboardShift = $derived(taskboard ? TASKBOARD_WIDTH : 0);
  const binders = $derived(!!space.description && !space.bindersOff);
  const descriptionRight = $derived(variant === "room" ? `${14 + plateWidth + 6 + taskboardShift + (boardShown ? BOARD_TOGGLE_WIDTH + 2 : 0)}px` : undefined);
  /** room width the door plate leaves for the door, the board and the binders */
  const VOLUME_TAG_WIDTH = 32;
  const plateReserve = $derived(
    90 + doorShift + taskboardShift + (boardShown ? BOARD_TOGGLE_WIDTH : 0) + (binders ? BINDERS_WIDTH : 0) + (listen?.open && listen.interactive ? VOLUME_TAG_WIDTH : 0),
  );

  // narrow rooms (see the @container rule): engines without container queries (Ruumble Client, Chromium 102) get the
  // class instead, the CSS only uses it there
  let wrapWidth = $state(0);
  const NARROW_ROOM = 220;
  const narrow = $derived(variant === "room" && wrapWidth > 0 && wrapWidth <= NARROW_ROOM);

  // the people listening in from elsewhere stand after the people present, as guests (#21); they share the room's tiles
  const guests = $derived(space.listening);
  const isGuest = (user: UserView) => guests.includes(user);
  const fit = $derived(
    variant === "room" ? fitPeople([...space.users, ...guests], peopleWidth, peopleHeight) : { shown: [...space.users, ...guests], hidden: [] },
  );
  // "entering …" only when Mumble takes a while: a quick move would only make it flicker (the aria-label says it at once)
  const ENTERING_TEXT_AFTER_MS = 600;
  let slow = $state(false);
  $effect(() => {
    if (!pending) return;
    const timer = setTimeout(() => (slow = true), ENTERING_TEXT_AFTER_MS);
    return () => {
      clearTimeout(timer);
      slow = false;
    };
  });
  const countLine = $derived(pending && slow ? t().space.enteringText : (subtitle ?? countText(space.users.length)));

  // the person card instead of the tooltip: for someone else who uses Ruumble (direct chat, ADR-0021) and for a
  // deafened person in the own room (nudge, ADR-0020); it stays while the pointer moves from the avatar onto the card
  const nudgeable = (user: UserView) => !!onnudge && !readonly && !isGuest(user) && canNudge(user, space.isSelf);
  const chatable = (user: UserView) => !!onchat && !readonly && canChat(user, true);
  const cardable = (user: UserView) => nudgeable(user) || chatable(user);
  let card = $state<{ session: number; anchor: HTMLElement } | null>(null);
  const cardUser = $derived(card ? [...space.users, ...guests].find((u) => u.session === card!.session && cardable(u)) : undefined);
  /** a new card waits a moment, so moving across a room does not flash one card after the other */
  const CARD_DELAY_MS = 200;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  function keepCard(): void {
    clearTimeout(hideTimer);
  }
  function dropCard(): void {
    clearTimeout(hideTimer);
    clearTimeout(showTimer);
    hideTimer = setTimeout(() => (card = null), 250);
  }
  function overPerson(e: PointerEvent): void {
    const anchor = (e.target as HTMLElement).closest<HTMLElement>("[data-session]");
    const user = anchor && [...space.users, ...guests].find((u) => u.session === Number(anchor.dataset.session));
    if (!anchor || !user || !cardable(user)) return;
    keepCard();
    if (card?.anchor === anchor) return;
    clearTimeout(showTimer);
    const next = { session: user.session, anchor };
    if (card) card = next; // a card is open already: it moves at once
    else showTimer = setTimeout(() => (card = next), CARD_DELAY_MS);
  }
  $effect(() => () => {
    clearTimeout(hideTimer);
    clearTimeout(showTimer);
  });

  function click() {
    if (space.isSelf || disabled || pending) return;
    onjoin(space.channelId);
  }
</script>

{#snippet person(user: UserView)}
  {#if isGuest(user)}
    <!-- a guest talks in their own room, not here: no talking ring -->
    <Avatar {user} guest tooltip={!cardable(user)} />
  {:else}
    <Avatar {user} {movable} talking={talking[user.session] ?? false} tooltip={!cardable(user)} dropTarget={dropSession === user.session} action={user.isSelf && onself && !readonly ? t().status.clickHint : undefined} />
  {/if}
{/snippet}

{#snippet icons()}
  {#if room?.muted}<span class="icon" title={t().space.mutedRoom}><VolumeX size={variant === "room" ? 16 : 18} /></span>{/if}
  {#if space.listeners.length > 0}
    <span class="icon" title={guests.length ? t().people.listeningNames(guests.length, guests.map((u) => u.name).join(", ")) : t().people.listening(space.listeners.length)}><Ear size={variant === "room" ? 16 : 18} /></span>
  {/if}
  {#if space.locked && !space.isSelf}<span class="icon" title={t().space.noAccessTitle}><Lock size={variant === "room" ? 14 : 16} /></span>{/if}
  {#if space.recording}<span class="rec" title={t().space.recording}>{t().space.recordingBadge}</span>{/if}
{/snippet}

<div class="wrap wrap-{variant}" class:lower={row === "bottom"} class:narrow bind:clientWidth={wrapWidth} style:flex-grow={room ? room.grow : undefined} style:--plate-reserve="{plateReserve}px" style:--door-shift="{doorShift}px">
<button
  type="button"
  class="room {variant}"
  class:raster={variant === "corridor"}
  class:mine={space.isSelf}
  class:listened={!!listen?.open}
  class:locked={disabled && !readonly}
  class:readonly
  class:pending
  class:slow={pending && slow}
  class:dropping={(dropping && dropSession === null) || movingIn}
  aria-label={ariaLabel}
  aria-disabled={disabled || space.isSelf || undefined}
  aria-busy={pending || undefined}
  data-channel={space.channelId}
  onclick={clickSelf}
  oncontextmenu={(e) => contextMenu(admin, e, space.channelId)}
  ondblclick={click}
  onkeydown={onActivateKey(click)}
  ondragover={dragOver}
  ondragleave={dragLeave}
  ondrop={dropFile}
>
  {#if variant === "room"}
    <!-- hovering someone with Ruumble shows the person card; the keyboard way is the directory board -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <span class="people" bind:clientWidth={peopleWidth} bind:clientHeight={peopleHeight} onpointerover={overPerson} onpointerout={dropCard}>
      {#each fit.shown as user (user.session)}
        {@render person(user)}
      {/each}
      {#if fit.hidden.length}
        {@const names = t().space.morePeople(fit.hidden.map((u) => u.name).join(", "))}
        <span class="person more" title={names} aria-label={names} role="img"><span class="more-tile" aria-hidden="true">+{fit.hidden.length}</span></span>
      {/if}
    </span>
    <!-- door plate on the corridor side, right-aligned; the full name in the tooltip -->
    <span class="plate" bind:clientWidth={plateWidth}>
      <span class="title">{@render icons()}<span class="name" title={title}>{title}</span>{#if space.users.length}<span class="mini-count"><Users size={12} />{space.users.length}</span>{/if}</span>
      <span class="count">{countLine}</span>
    </span>
  {:else}
    <!-- in the corridor the content stays in view while the floor plan scrolls sideways -->
    <span class="content">
    <span class="label">
      <span class="title">
        {title}
        {@render icons()}
      </span>
      <span class="count">{countLine}</span>
    </span>
    {#if fit.shown.length > 0}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <span class="people" onpointerover={overPerson} onpointerout={dropCard}>
        {#each fit.shown as user (user.session)}
          {@render person(user)}
        {/each}
      </span>
    {/if}
    </span>
  {/if}
</button>
{#snippet notesToggle()}
  <button
    type="button"
    class="notes toggle"
    aria-label={boardLabel}
    title={`${t().board.title} (${SHORTCUT_KEYS.toggleBoard.toUpperCase()})`}
    aria-keyshortcuts={SHORTCUT_KEYS.toggleBoard.toUpperCase()}
    aria-expanded={boardOpen}
    aria-controls="board-panel"
    style:right={variant === "room" ? `${14 + plateWidth + 6 + taskboardShift}px` : undefined}
    onclick={ontoggleboard}
  >
    <!-- remounted for every further unseen post, so the new note lands again -->
    {#key boardFresh && boardUnseen}<BoardNotes fresh={boardFresh} />{/key}
  </button>
{/snippet}
{#snippet notesSign()}
  <span class="notes toggle sign" role="img" aria-label={t().board.insideOnly} title={t().board.insideOnly} style:right="{14 + plateWidth + 6 + taskboardShift}px">
    <BoardNotes />
  </span>
{/snippet}
{#snippet plant()}
  {#if tendable}
    <button type="button" class="plant-spot plant-{variant} tend" aria-label={tendLabel} title={tendLabel} onclick={ontend}><Plant size={variant === "room" ? 30 : 26} /></button>
  {:else}
    <span class="plant-spot plant-{variant}"><Plant size={variant === "room" ? 30 : 26} subtle /></span>
  {/if}
{/snippet}
{#if furnishable}
  <button type="button" class="bucket-spot furnish" aria-label={furnishLabel} title={furnishLabel} onclick={onfurnish}><PaintBucket /></button>
{/if}
{#if variant === "room"}
  <!-- the door at the corridor wall (outside the room's button: inside Ruumble Client it is a button of its own, #19) -->
  <ListenDoor room={space.name} channelId={space.channelId} closed={disabled && !readonly} heard={space.listeners.length > 0} lower={row === "bottom"} {listen} ontoggle={ontogglelisten} onvolume={onlistenvolume} />
{/if}
{#if boardToggle}{@render notesToggle()}{:else if boardSign}{@render notesSign()}{/if}
{#if taskboard}
  <button
    type="button"
    class="taskboard-spot taskboard-{variant}"
    class:active={taskboardOpen}
    aria-label={taskboardText}
    title={space.isSelf ? `${t().taskboard.title} (${SHORTCUT_KEYS.taskboard.toUpperCase()})` : t().taskboard.title}
    aria-expanded={taskboardOpen}
    aria-controls="taskboard-panel"
    data-taskboard={space.channelId}
    style:right={variant === "room" ? `${14 + plateWidth + 6}px` : variant === "corridor" ? `calc(60px + ${binders ? BINDERS_WIDTH + 6 : 0}px + var(--corridor-end, 0px))` : undefined}
    onclick={ontaskboard}
    disabled={!ontaskboard}
  >
    <TaskBoardGraphic {look} open={taskboard.open} helping={taskboard.helping.length} fresh={flagIsNew(taskboard, now)} width={variant === "room" ? 44 : 40} />
  </button>
{/if}
{#if notice && onnoticeexpire}
  <RoomNotice notice={notice.current} waiting={notice.waiting.length} lower={variant === "room" && row === "bottom"} onexpire={onnoticeexpire} onopen={taskboard && ontaskboard ? ontaskboard : undefined} />
{/if}
{#if binders}
  <span class="description-spot description-{variant}" style:right={descriptionRight}>
    <DescriptionPopover channelId={space.channelId} name={descriptionName} description={space.description} size={variant === "room" ? 20 : 23} />
  </span>
{/if}
{@render plant()}
{#if card && cardUser}
  <PersonCard user={cardUser} anchor={card.anchor} talking={talking[cardUser.session] ?? false} onenter={keepCard} onleave={dropCard}
    onnudge={onnudge && nudgeable(cardUser) ? (user) => { card = null; onnudge(user); } : undefined}
    onchat={onchat && chatable(cardUser) ? (user) => { card = null; onchat(user); } : undefined}
    onparcel={onparcel && chatable(cardUser) ? (user) => { card = null; onparcel(user); } : undefined} />
{/if}
</div>

<style>
  /* basis = horizontal padding of the room, so the widths are distributed as without the wrapper */
  .wrap { position: relative; display: flex; flex-basis: 44px; min-width: 0; }
  /* the width follows the people in the room (roomGrow): changes glide; names stay readable */
  .wrap-room { min-width: 190px; transition: flex-grow var(--dur-slow) var(--ease-out); container-type: inline-size; }
  .content { display: contents; }
  /* corridor: the label on the left (it stays in view while the floor plan scrolls sideways), the people in the middle,
     the right part for the binders and the plant */
  .room.corridor .content {
    flex: 1; display: grid; grid-template-columns: minmax(120px, 1fr) auto minmax(0, 1fr); align-items: center; gap: 24px; min-width: 0;
  }
  .room.corridor .content .label { position: sticky; left: calc(22px + var(--corridor-tabs-left, 0px)); justify-self: start; margin-left: var(--corridor-tabs-left, 0px); }
  .room.corridor .content .people { justify-content: center; }
  .wrap-corridor { flex: none; }
  .wrap-open { flex-grow: 1; }
  .room {
    position: relative; border: 0; margin: 0; padding: 20px 22px; background: var(--color-paper);
    text-align: left; cursor: pointer; display: flex; flex-direction: column; align-items: flex-start; gap: 14px;
    flex: 1 1 auto; min-width: 0; width: 100%; transition: background var(--dur) var(--ease-out);
  }
  .room:hover { background: var(--color-surface); }
  .room:focus-visible { outline: 3px solid var(--color-sky); outline-offset: -7px; }
  .room.mine, .room.mine:hover { background: var(--color-blue-100); cursor: default; }
  .room.locked { cursor: not-allowed; }
  .room.readonly { cursor: default; }
  .room.locked:hover { background: var(--color-paper); }
  .room.pending { cursor: progress; }
  /* a room the user listens to (#19): a soft glow spreading from its door (door centre 58 px from the left) */
  .wrap-room > .room.listened { background-image: radial-gradient(circle 300px at calc(58px + var(--door-shift, 0px)) 100%, var(--listen-glow), transparent 100%); }
  .wrap-room.lower > .room.listened { background-image: radial-gradient(circle 300px at calc(58px + var(--door-shift, 0px)) 0%, var(--listen-glow), transparent 100%); }
  /* a file dragged over a space with someone to send it to (tube mail) */
  .room.dropping { outline: 3px dashed var(--color-blue-500); outline-offset: -6px; background: var(--color-surface); }
  .room.pending.slow .count { color: var(--color-link); }

  /* Rooms (design "Grundriss: Flurseite"): a 48 px door strip on the corridor side holds the plant behind the door,
     the door and, right-aligned, the board and the door plate; the people fill the rest from the far wall.
     Upper row: corridor side below; lower row (.lower): mirrored. */
  .wrap-room > .room { padding: 12px 14px calc(var(--door-strip) + 8px); gap: 0; }
  .wrap-room.lower > .room { padding: calc(var(--door-strip) + 8px) 14px 12px; }
  .wrap-room .people { flex: 1 1 auto; min-height: 0; width: 100%; display: flex; flex-wrap: wrap; justify-content: center; align-content: center; gap: 6px 3px; }
  /* the people stand in the middle of their area: one alone, two side by side, every row centred */
  /* no clipping: fitPeople renders only the tiles that fit, and the rings of the own and talking people reach beyond the tile */
  .more { display: flex; flex-direction: column; align-items: center; width: 60px; height: 63px; }
  .more-tile {
    width: 44px; height: 44px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
    background: var(--color-blue-50); color: var(--color-ink); font-size: 14px; font-weight: 700;
  }
  .plate {
    position: absolute; right: 14px; bottom: 8px; max-width: calc(100% - 14px - var(--plate-reserve, 90px));
    display: flex; flex-direction: column; align-items: flex-end; text-align: right; line-height: 1.25;
  }
  .lower .plate { bottom: auto; top: 8px; }
  .wrap-room .title { gap: 6px; flex-wrap: nowrap; max-width: 100%; font-size: 15px; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .wrap-room .count { margin-top: 1px; font-size: 12px; color: var(--color-blue-700); }
  .mini-count { display: none; align-items: center; gap: 2px; flex: none; font-size: 12px; font-weight: 700; color: var(--color-blue-700); }
  /* narrow rooms: the count moves behind the name */
  @container (max-width: 220px) {
    .wrap-room .count { display: none; }
    .mini-count { display: inline-flex; }
  }
  /* the same without container queries (Ruumble Client, Chromium 102): the class comes from the measured width */
  @supports not (container-type: inline-size) {
    .wrap-room.narrow .count { display: none; }
    .wrap-room.narrow .mini-count { display: inline-flex; }
  }

  /* board toggle without a box: only the notes, on hover they lift slightly. In a room left of the door plate
     (its right offset comes from the plate's width), in the open floor top right */
  .notes.toggle {
    position: absolute; top: 12px; right: 12px; border: 0; background: transparent; padding: 4px; margin: -4px; border-radius: var(--radius-md);
    min-width: 44px; min-height: 44px; display: flex; align-items: center; justify-content: center; cursor: pointer;
    transition: transform var(--dur) var(--ease-out);
  }
  /* the cork board hangs on the wall (#29), centred on the task board's board: it reaches 2.5 px above and below it.
     Upper row: the task board stands on the baseline 8 px from the wall, its board spans 22 to 44 px; lower row: the
     task board hangs from 8 px (flag first), its board spans 24 to 46 px. The button has 4 px padding. */
  .wrap-room .notes.toggle { top: auto; bottom: 15.5px; margin: 0; min-width: 40px; min-height: 40px; align-items: flex-end; }
  .wrap-room.lower .notes.toggle { bottom: auto; top: 9.5px; align-items: flex-start; }
  .wrap-room .notes.toggle :global(svg) { width: 40px; height: 27px; }
  .notes.toggle.sign { cursor: default; opacity: 0.75; }
  .notes.toggle.sign:hover { transform: none; }
  .notes.toggle:not(.sign):hover { transform: translateY(-2px) rotate(-2deg) scale(1.06); }
  .notes.toggle:focus-visible { outline: 3px solid var(--color-sky); outline-offset: 0; }

  /* the task board (#29): in a room between the door plate and the board notes, its wheels on the baseline of the people
     count (8 px from the wall, like the plate); in the corridor left of the binders; top right in an open floor */
  .taskboard-spot {
    position: absolute; z-index: 1; display: flex; align-items: flex-end; justify-content: center; padding: 0; border: 0;
    background: transparent; border-radius: var(--radius-md); cursor: pointer; transition: transform var(--dur) var(--ease-out);
  }
  .taskboard-spot:disabled { cursor: default; }
  .taskboard-spot.taskboard-room { bottom: 8px; }
  .lower .taskboard-spot.taskboard-room { bottom: auto; top: 0; }
  .taskboard-spot.taskboard-corridor { top: 50%; transform: translateY(-50%); }
  .taskboard-spot.taskboard-open { top: 12px; right: 56px; }
  .taskboard-spot:not(:disabled):hover, .taskboard-spot.active { transform: translateY(-2px) scale(1.05); }
  .taskboard-spot.taskboard-corridor:not(:disabled):hover, .taskboard-spot.taskboard-corridor.active { transform: translateY(calc(-50% - 2px)) scale(1.05); }
  .taskboard-spot:focus-visible { outline: 3px solid var(--color-sky); outline-offset: 0; }

  /* binders with the description: in the door strip, in the corridor left of the plant, top right in an open floor */
  .description-spot { position: absolute; display: flex; }
  .description-spot.description-room { bottom: 4px; }
  /* lower row: the binders stand on the task board's baseline (its feet are 52 px from the wall; the drawing's body starts about as far from the wall as the room name) */
  .lower .description-spot.description-room { bottom: auto; top: 16px; }
  .description-room :global(.binders-toggle) { margin: 0; align-items: flex-end; }
  /* in the corridor the binders stand on the same floor as the plant: the same box, both at its bottom */
  .description-spot.description-corridor {
    top: 50%; right: calc(60px + var(--corridor-end, 0px)); transform: translateY(-50%); box-sizing: border-box; height: 44px; padding-bottom: 2px; align-items: flex-end;
  }
  .description-corridor :global(.binders-toggle) { align-items: flex-end; }
  .description-spot.description-open { top: 12px; right: 12px; }

  /* plant (care, ADR-0014): in a room behind the door in the door strip, bottom right in an open floor, at the
     right end of the corridor */
  .plant-spot {
    position: absolute; right: 10px; bottom: 8px; display: flex; align-items: flex-end; justify-content: center;
    min-width: 44px; min-height: 44px; padding: 2px; border: 0; background: transparent; border-radius: var(--radius-md);
    pointer-events: none;
  }
  .plant-spot.plant-room { left: 4px; right: auto; bottom: 8px; min-width: 30px; min-height: 36px; width: 30px; height: 36px; padding: 0; }
  .lower .plant-spot.plant-room { bottom: auto; top: 8px; }
  /* paint bucket (room setup): beside the plant, on the same floor as the plant (both drawings end on the same grid line) */
  .bucket-spot {
    position: absolute; left: 32px; bottom: 8px; display: flex; align-items: flex-end; justify-content: center;
    width: 30px; height: 36px; padding: 0; border: 0; background: transparent; border-radius: var(--radius-md);
    cursor: pointer; transition: transform var(--dur) var(--ease-out);
  }
  .lower .bucket-spot { bottom: auto; top: 8px; }
  .bucket-spot:hover { transform: translateY(-2px) rotate(3deg) scale(1.08); }
  .bucket-spot:focus-visible { outline: 3px solid var(--color-sky); outline-offset: 0; }
  /* at the right edge of the view, also when the floor plan scrolls sideways (FloorPlan sets --corridor-end) */
  .plant-spot.plant-corridor { bottom: auto; top: 50%; right: calc(14px + var(--corridor-end, 0px)); transform: translateY(-50%); }
  .plant-spot.tend { pointer-events: auto; cursor: pointer; transition: transform var(--dur) var(--ease-out); }
  .plant-spot.tend:hover { transform: translateY(-2px) rotate(3deg) scale(1.08); }
  .plant-spot.plant-corridor.tend:hover { transform: translateY(calc(-50% - 2px)) rotate(3deg) scale(1.08); }
  .plant-spot.tend:focus-visible { outline: 3px solid var(--color-sky); outline-offset: 0; }

  .title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 16px; font-weight: 700; }
  .icon { display: inline-flex; flex: none; color: var(--color-link); }
  .rec { font-size: 12px; font-weight: 700; color: var(--color-alert); white-space: nowrap; }
  .count { font-size: 13px; color: var(--color-blue-700); display: block; margin-top: 4px; }
  .people { display: flex; flex-wrap: wrap; gap: 12px; }

  .raster {
    background-color: var(--color-paper);
    background-image: radial-gradient(var(--raster-dot) 2px, transparent 2.4px);
    background-size: 10px 10px;
  }
  .room.corridor { height: var(--corridor-height); flex: none; flex-direction: row; align-items: center; gap: 24px; }
  .room.corridor:hover { background-color: var(--color-surface); }
  .room.corridor.mine { background-color: var(--color-blue-100); }
  .room.corridor .label { min-width: 120px; }
  .room.open { flex-grow: 1; } /* inside .wrap-open */
  .room.open .title { font-size: 20px; }
</style>
