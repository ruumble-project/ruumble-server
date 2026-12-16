<script lang="ts">
  import Unplug from "@lucide/svelte/icons/unplug";
  import { untrack } from "svelte";
  import type { MockAdapter } from "./lib/adapter/mock.ts";
  import { FEW_ROOMS, ownPlace, spaceKind } from "./lib/model/building.ts";
  import { floatSide } from "./lib/model/float.ts";
  import type { RuumbleState } from "./lib/state.svelte.ts";
  import DebugPanel from "./lib/ui/DebugPanel.svelte";
  import { setDeskAdmin } from "./lib/desk/admin.ts";
  import FloorPlan from "./lib/ui/FloorPlan.svelte";
  import { t } from "./lib/i18n/index.svelte.ts";
  import { unlockAudioOnFirstUse } from "./lib/nudge.ts";
  import { shortcutOf } from "./lib/shortcuts.ts";
  import PairForm from "./lib/ui/PairForm.svelte";
  import PluginHelp from "./lib/ui/PluginHelp.svelte";
  import TopBar from "./lib/ui/TopBar.svelte";
  import Sidebar from "./lib/ui/sidebar/Sidebar.svelte";
  import CafeteriaLight from "./lib/ui/cafeteria/CafeteriaLight.svelte";
  import CareDialog from "./lib/ui/CareDialog.svelte";
  import KeysDialog from "./lib/ui/KeysDialog.svelte";
  import MaintenanceDialog from "./lib/ui/MaintenanceDialog.svelte";
  import BuildingOverview from "./lib/ui/overview/BuildingOverview.svelte";
  import ShortcutsDialog from "./lib/ui/ShortcutsDialog.svelte";
  import RoomEditDialog from "./lib/ui/RoomEditDialog.svelte";
  import NoticesDialog from "./lib/ui/NoticesDialog.svelte";
  import StatusDialog from "./lib/ui/StatusDialog.svelte";
  import ChatToast from "./lib/ui/chat/ChatToast.svelte";
  import TubeDialog from "./lib/ui/tube/TubeDialog.svelte";
  import KeyDialog from "./lib/ui/desk/KeyDialog.svelte";
  import TubePanel from "./lib/ui/tube/TubePanel.svelte";
  import TubeToast from "./lib/ui/tube/TubeToast.svelte";

  let { app, mock = null }: { app: RuumbleState; mock?: MockAdapter | null } = $props();
  // Ruumble Client: right click and drag and drop administer the building like in Mumble (only inside the client)
  // (the DeskState of an app never changes: read once)
  setDeskAdmin(untrack(() => app.desk));

  const building = $derived(app.building);
  const floor = $derived(app.floor);
  // few rooms: the open sidebar gets more width (not when it floats over the floor plan)
  // the closed sidebar: its tabs at the corridor's end, on the side the sidebar floats on (right when docked)
  const tabsInCorridor = $derived(app.sidebarTab !== null || app.inCafeteria || app.readonly && !app.desk.available ? null
    : app.boardFloating && app.boardSide === "left" ? "left" : "right");
  const fewRooms = $derived(app.sidebarTab !== null && !app.boardFloating && !!floor && floor.rooms.length > 0 && floor.rooms.length <= FEW_ROOMS);

  // listening in (#19): whatever breaks the rules (another floor, the own room, a closed room) ends at once, also
  // listening Mumble restored on connect or that was started from Mumble's own menu
  $effect(() => app.enforceListening());
  $effect(() => app.reportListening());

  // floating sidebar: on the side where the own room stays fully visible, its tabs in the outer wall there. Measured
  // again when the floor or the people change, when the window resizes and when the rooms have finished resizing (they
  // animate their width). Also while it is closed, so the tabs do not change sides when it opens.
  let plan = $state<HTMLElement | null>(null);
  $effect(() => {
    if (!plan || !app.boardFloating) return;
    void [app.floor, app.snapshot, app.sidebarTab];
    const el = plan;
    /** the pane's width, measured from the token while it is closed */
    const paneWidth = (): number => {
      const pane = el.querySelector<HTMLElement>(".sidebar .pane");
      if (pane) return pane.offsetWidth;
      const probe = document.createElement("div");
      probe.style.cssText = "position: absolute; visibility: hidden; width: var(--board-width)";
      el.append(probe);
      const width = probe.offsetWidth;
      probe.remove();
      return width;
    };
    const measure = () => {
      const room = el.querySelector<HTMLElement>(".floorplan .mine");
      // pane and tabs lie over the floor plan together and keep a wall's width of distance to the room
      const floorplan = el.querySelector<HTMLElement>(".floorplan") ?? el;
      const style = getComputedStyle(el);
      const width = paneWidth() + (parseFloat(style.getPropertyValue("--corridor-tabs-width")) || 0) + parseFloat(style.paddingLeft);
      app.boardSide = floatSide(room?.getBoundingClientRect() ?? null, floorplan.getBoundingClientRect(), width);
    };
    measure();
    window.addEventListener("resize", measure);
    el.addEventListener("transitionend", measure);
    el.addEventListener("scroll", measure, true); // a wide floor plan scrolls sideways
    return () => {
      window.removeEventListener("resize", measure);
      el.removeEventListener("transitionend", measure);
      el.removeEventListener("scroll", measure, true);
    };
  });

  // the tab says where one is: "Let's talk · Ruumble"; without an own place just "Ruumble"
  $effect(() => {
    const place = building && app.snapshot ? ownPlace(building, app.snapshot) : null;
    app.notices.setBaseTitle(place ? `${place.name} · Ruumble` : "Ruumble");
  });

  // a file dropped where nothing takes it would replace Ruumble with the file in this tab: the drop is swallowed here,
  // after the board, the rooms and the send dialog had their turn (tube mail, ADR-0022)
  function guardFiles(e: DragEvent): void {
    if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    if (e.type === "dragover") e.dataTransfer.dropEffect = "none";
  }

  // a nudge plays a sound (ADR-0020); browsers allow that only after the page was used once
  $effect(() => unlockAudioOnFirstUse());
  // the cafeteria is a quiet room (#37): the sidebar closes on the way in
  $effect(() => {
    if (app.inCafeteria) untrack(() => app.closeSidebar());
  });

  // keyboard shortcuts (lib/shortcuts.ts): only in the building view; the board needs an own user
  function onkeydown(e: KeyboardEvent): void {
    // handled already, e.g. P on a person of the directory board, which closes the overview on the way
    if (!building || app.connection !== "connected" || e.defaultPrevented) return;
    const shortcut = shortcutOf(e, !!document.querySelector("dialog[open]"));
    if (shortcut === "toggleBoard" && !app.readonly) {
      e.preventDefault();
      app.toggleBoard();
    } else if (shortcut === "taskboard" && !app.readonly) {
      e.preventDefault();
      app.toggleOwnTaskBoard();
    } else if (shortcut === "status" && app.me) {
      e.preventDefault();
      void app.openStatus();
    } else if (shortcut === "help") {
      e.preventDefault();
      app.helpOpen = true;
    } else if (shortcut === "overview") {
      e.preventDefault();
      app.openOverview();
    } else if (shortcut === "chat" && (app.me || app.desk.available)) {
      e.preventDefault();
      app.chat.toggle();
    }
  }
</script>

<svelte:window {onkeydown} ondragover={guardFiles} ondrop={guardFiles} />

<div class="app">
  {#if app.connection === "unpaired"}
    <div class="screen" role="status">
      <Unplug size={40} />
      <strong>{t().screens.notPairedTitle}</strong>
      <!-- inside Ruumble Client the plugin is built in: no download and install steps (ADR-0024) -->
      <span>{app.desk.available ? t().screens.deskNotPairedText : t().screens.notPairedText}</span>
      <PairForm {app} />
      {#if !app.desk.available}<PluginHelp versions={app.versions} />{/if}
    </div>
  {:else if !building}
    <div class="screen" role="status">{t().screens.connecting}</div>
  {:else if !app.preview && (app.plugin === "disconnected" || !building.self)}
    <div class="screen" role="status">
      <Unplug size={40} />
      <strong>{t().common.mumbleOffline}</strong>
      {#if app.desk.available}
        <span>{t().screens.deskOfflineText(building.name)}</span>
        <button type="button" class="desk-connect" onclick={() => app.desk.openConnect()}>{t().desk.connect}</button>
      {:else}
        <span>{t().screens.mumbleOfflineText(building.name)}</span>
        <PluginHelp versions={app.versions} />
      {/if}
    </div>
  {:else}
    <!-- top bar instead of an elevator column: the floor plan gets the full width -->
    <TopBar {app} {building} {floor} />

    <!-- the closed sidebar's tabs sit at one end of the corridor: what is in the corridor keeps its distance from them -->
    <div class="plan" class:few={fewRooms} bind:this={plan} style:--corridor-tabs-right={tabsInCorridor === "right" ? "var(--corridor-tabs-width)" : undefined}
      style:--corridor-tabs-left={tabsInCorridor === "left" ? "var(--corridor-tabs-width)" : undefined}>
      {#if floor}
        <!-- also when vacant: if the user is on a locked floor, its notice appears there -->
        <FloorPlan
          {floor}
          readonly={app.readonly}
          pendingChannel={app.pendingChannel}
          talking={app.talking}
          onjoin={(id) => app.join(id)}
          boardOpen={app.boardOpen}
          boardUnseen={app.boardUnseen}
          ontoggleboard={() => app.toggleBoard()}
          ontend={(target) => app.openCare(target)}
          onfurnish={app.desk.available && app.desk.canEditChannels ? (id) => (app.editChannelId = id) : undefined}
          onnudge={(user) => void app.nudge(user)}
          onchat={app.inCafeteria ? undefined : (user) => { if (user.person) app.chat.open(user.person, user.name); }}
          onparcel={(user) => { if (user.person) app.tube.compose(null, [user.person]); }}
          ondropfile={(file, people) => app.tube.compose(file, people)}
          onself={() => void app.openStatus()}
          listenOf={(room) => app.listenView(floor, room)}
          ontogglelisten={(id) => app.desk.listen?.toggle(id)}
          onlistenvolume={(id, db) => app.desk.listen?.setVolume(id, db)}
          taskboardOpen={app.taskboard.channelId}
          ontaskboard={(id) => app.toggleTaskBoard(id)}
          notices={app.taskboard.notices}
          onnoticeexpire={(id, key) => app.taskboard.expire(id, key)}
        />
      {:else}
        <div class="vacancy" role="status">
          <strong>{t().screens.vacancyTitle}</strong>
          <span>{t().screens.vacancyText}</span>
        </div>
      {/if}
      <!-- the cafeteria in the lobby (#30): its light and its sign, on every floor -->
      {#if !building.cafeteria.locked}<CafeteriaLight cafeteria={building.cafeteria} readonly={app.readonly} floorId={floor?.channelId ?? null} onjoin={() => void app.goVia(0)}
        returnTo={app.returnChannel !== null ? { id: app.returnChannel, name: app.snapshot?.channels.find((c) => c.id === app.returnChannel)?.name ?? "" } : null}
        onreturn={(id) => void app.goVia(id)} />{/if}
      <!-- board, task board and Ruumble in a box: one pane beside the floor plan, the tabs in the outer wall -->
      <Sidebar {app} />
    </div>
    {#if app.care}<CareDialog {app} />{/if}
    {#if app.keysOpen}<KeysDialog {app} />{/if}
    {#if app.maintenanceOpen}<MaintenanceDialog {app} />{/if}
    {#if app.statusOpen}<StatusDialog {app} />{/if}
    {#if app.noticesOpen}<NoticesDialog {app} />{/if}
    {#if app.desk.transmit?.keyDialogOpen}<KeyDialog transmit={app.desk.transmit} />{/if}
    {#if app.helpOpen}<ShortcutsDialog onclose={() => (app.helpOpen = false)} />{/if}
    {#if app.editChannelId !== null}
      {@const editing = app.snapshot?.channels.find((c) => c.id === app.editChannelId)}
      {#if editing}<RoomEditDialog {app} channel={editing} kind={spaceKind(building, editing.id)} />{/if}
    {/if}
    {#if app.overviewOpen && building}<BuildingOverview {app} {building} />{/if}
    {#if app.me}
      <ChatToast {app} />
      {#if app.tube.panel}<TubePanel {app} />{:else}<TubeToast {app} />{/if}
      {#if app.tube.draft}<TubeDialog {app} />{/if}
    {/if}
  {/if}

  {#if app.connection === "reconnecting" && building}
    <div class="toast" role="status">{t().screens.reconnecting}</div>
  {:else if app.notice}
    <div class="toast" role="alert">
      {app.notice.text}
      {#if app.notice.action}
        {@const action = app.notice.action}
        <button type="button" class="act" onclick={() => { action.run(); app.dismissNotice(); }}>{action.label}</button>
      {/if}
      <button type="button" aria-label={t().screens.dismissNotice} onclick={() => app.dismissNotice()}>×</button>
    </div>
  {/if}
</div>

{#if mock}<DebugPanel {mock} {app} />{/if}

<style>
  .app {
    /* the full window, scaled down to the minimum width and to the height where rooms still hold two rows of people;
       below that the page scrolls. The board measures against the width. */
    width: 100%; min-width: var(--app-min-width); height: 100vh;
    min-height: calc(16px + var(--topbar-height) + 12px + var(--plan-min-height) + 24px); padding: 16px 32px 24px;
    display: flex; flex-direction: column; gap: 12px; overflow: hidden; container-type: inline-size;
  }

  /* floor with 1–2 rooms: floor plan and board share the width */
  .plan.few :global(.floorplan), .plan.few :global(.sidebar) { flex: 1 1 0; min-width: 340px; }
  .plan.few :global(.sidebar .pane) { flex: 1; width: auto; }

  /* floor plan: walls = 4 px dark blue as gap */
  .app { --plan-min-height: calc(var(--room-min-top) + var(--corridor-height) + var(--room-min-bottom) + 4 * var(--wall)); }
  .plan {
    --corridor-tabs-width: 26px;
    position: relative; flex: 1 1 auto; min-height: var(--plan-min-height); padding: var(--wall); background: var(--color-wall);
    display: flex; gap: var(--wall); box-shadow: var(--plan-frame, none);
  }
  .vacancy, .screen {
    flex-grow: 1; display: flex; flex-direction: column; justify-content: center; gap: 8px; padding: 40px;
    background: var(--color-paper); font-size: 15px; color: var(--color-blue-700);
  }
  .vacancy strong, .screen strong { font-size: 20px; color: var(--color-ink); }
  .screen { align-items: center; text-align: center; color: var(--color-ink); }
  .desk-connect {
    min-height: 44px; margin-top: 8px; padding: 10px 16px; border: 0; border-radius: var(--radius-md);
    background: var(--color-ink); color: var(--color-paper); font: inherit; font-weight: 700; cursor: pointer;
  }
  .desk-connect:hover { background: var(--color-ink-soft); }
  .desk-connect:focus-visible { outline: 3px solid var(--color-sky); outline-offset: 2px; }

  .toast {
    position: fixed; left: 50%; bottom: 32px; transform: translateX(-50%); display: flex; align-items: center; gap: 16px;
    padding: 12px 16px; border-radius: var(--radius-md); background: var(--color-ink); color: var(--color-paper); font-size: 15px;
  }
  .toast button { border: 0; background: transparent; color: var(--color-paper); font-size: 20px; cursor: pointer; min-width: 44px; min-height: 44px; }
  /* one action beside the text (#38: "Open folder"): an outlined button on the dark notice */
  .toast .act {
    flex: none; padding: 0 14px; border: 1px solid var(--color-plate-muted); border-radius: var(--radius-md); font: inherit; font-size: 14px; font-weight: 700;
    white-space: nowrap;
  }
  .toast .act:hover { background: rgb(255 255 255 / 0.12); }
  .toast button:focus-visible { outline: 3px solid var(--color-sky); outline-offset: 2px; }
</style>
