<script lang="ts">
  // The sidebar (#37): the board, the task board and Ruumble in a box share one place beside the floor plan. Closed, the
  // outer wall stays a wall: only a small toolbar sits on its outside at the corridor, with the icons of the tabs (their
  // names in the tooltip) and what waits on each (new posts, open requests, unread messages). Open, the tabs line the
  // whole wall as narrow file tabs with an icon and a short title written down the tab; the tab in view, or its key,
  // closes the sidebar again. Only what the own place has is offered: no task board, no Tasks tab. Docked it is a column beside
  // the floor plan, floating it lies over it (the board's view menu); the tabs stay in the wall either way, on the
  // side where the own room stays free (model/float.ts).
  import ChevronLeft from "@lucide/svelte/icons/chevron-left";
  import ChevronRight from "@lucide/svelte/icons/chevron-right";
  import Inbox from "@lucide/svelte/icons/inbox";
  import Presentation from "@lucide/svelte/icons/presentation";
  import StickyNote from "@lucide/svelte/icons/sticky-note";
  import { t } from "../../i18n/index.svelte.ts";
  import { SHORTCUT_KEYS } from "../../shortcuts.ts";
  import type { RuumbleState, SidebarTab } from "../../state.svelte.ts";
  import BoardPanel from "../board/BoardPanel.svelte";
  import ChatPanel from "../chat/ChatPanel.svelte";
  import TaskPanel from "../taskboard/TaskPanel.svelte";

  let { app }: { app: RuumbleState } = $props();

  const tab = $derived(app.sidebarTab);
  const left = $derived(app.boardFloating && app.boardSide === "left");
  const own = $derived(app.ownTaskBoard);
  const openRequests = $derived(own !== null ? (app.snapshot?.taskboards?.[String(own)]?.open ?? 0) : 0);
  const unread = $derived(app.chat.unread + app.desk.unread);
  const boardLabel = $derived(t().sidebar.board(tab === "board" ? 0 : app.boardUnseen));
  const tasksLabel = $derived(t().sidebar.tasks(openRequests));
  const boxLabel = $derived(unread ? `${t().box.title}, ${t().chat.unread(unread)}` : t().box.title);

  interface Tab {
    id: SidebarTab;
    label: string;
    /** the short title on the tab */
    short: string;
    key: string;
    count: number;
    enabled: boolean;
    /** why it cannot be opened, in its tooltip */
    why?: string;
  }
  const tabs = $derived<Tab[]>([
    { id: "board", label: boardLabel, short: t().sidebar.short.board, key: SHORTCUT_KEYS.toggleBoard, count: tab === "board" ? 0 : app.boardUnseen, enabled: !app.readonly },
    { id: "tasks", label: tasksLabel, short: t().sidebar.short.tasks, key: SHORTCUT_KEYS.taskboard, count: openRequests, enabled: !app.readonly && (own !== null || tab === "tasks"), why: t().taskboard.noneHere },
    { id: "box", label: boxLabel, short: t().sidebar.short.box, key: SHORTCUT_KEYS.chat, count: tab === "box" ? 0 : unread, enabled: !!app.me || app.desk.available },
  ]);
  // not in the cafeteria, a quiet room (state.inCafeteria)
  // only what the own place has (a room without a task board has no Tasks tab); the tab in view always
  const offered = $derived(tabs.filter((x) => x.enabled || x.id === tab));
  const shown = $derived(!app.inCafeteria && offered.length > 0);

  // closed: the toolbar at the height of the corridor of the floor on screen (else in the middle of the wall)
  let host = $state<HTMLElement | null>(null);
  let corridor = $state<{ top: number; height: number } | null>(null);
  $effect(() => {
    void app.floor;
    const plan = host?.closest(".plan");
    if (!plan || tab !== null) return;
    const measure = (): void => {
      const c = plan.querySelector(".floorplan .wrap-corridor");
      if (!c) return void (corridor = null);
      const p = plan.getBoundingClientRect();
      const r = c.getBoundingClientRect();
      corridor = { top: r.top - p.top, height: r.height };
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(plan);
    return () => observer.disconnect();
  });
</script>

{#if shown}
  <div class="sidebar" class:open={tab !== null} class:floating={app.boardFloating} class:left bind:this={host}
    style:--corridor-top={corridor ? `${corridor.top}px` : undefined} style:--corridor-height={corridor ? `${corridor.height}px` : undefined}>
    {#if tab}
      <div class="pane">
        {#if tab === "tasks"}<TaskPanel {app} />{:else if tab === "board"}<BoardPanel {app} />{:else}<ChatPanel {app} />{/if}
      </div>
    {/if}
    <nav class="rail" aria-label={t().sidebar.label}>
      <!-- one button closes the whole sidebar, above its tabs (the pages have none of their own); the key of the tab in view -->
      {#if tab}
        {@const key = tabs.find((x) => x.id === tab)?.key ?? ""}
        <button type="button" class="close" aria-label={t().sidebar.close} title={t().common.withKey(t().sidebar.close, key)} aria-keyshortcuts={key.toUpperCase()} onclick={() => app.closeSidebar()}>
          {#if left}<ChevronLeft size={18} strokeWidth={2.4} aria-hidden="true" />{:else}<ChevronRight size={18} strokeWidth={2.4} aria-hidden="true" />{/if}
        </button>
      {/if}
      {#each offered as x (x.id)}
        {@const Icon = x.id === "board" ? StickyNote : x.id === "tasks" ? Presentation : Inbox}
        {@const title = t().common.withKey(x.enabled || !x.why ? x.label : x.why, x.key)}
        <button
          type="button" class="tab is-{x.id}" aria-pressed={tab === x.id} aria-label={x.label} {title} aria-keyshortcuts={x.key.toUpperCase()}
          disabled={!x.enabled} data-chat-button={x.id === "box" ? "" : undefined} onclick={() => app.showTab(x.id)}
        >
          <Icon size={15} strokeWidth={2.4} aria-hidden="true" />
          {#if tab !== null}<span class="title" aria-hidden="true">{x.short}</span>{/if}
          {#if x.count}<span class="count" aria-hidden="true">{x.count > 99 ? "99+" : x.count}</span>{/if}
        </button>
      {/each}
    </nav>
  </div>
{/if}

<style>
  /* the tabs hang on the side of the open pane like the tabs of a binder's pages: dark as the walls, the tab in view in
     the colour of the pane and part of it */
  /* --pane-head-height: one height for the heads of the three pages (the board's row of tools sets it) */
  .sidebar { --pane-head-height: 53px; --rail-width: var(--corridor-tabs-width, 26px); display: flex; flex-shrink: 0; min-height: 0; }
  .sidebar.left { order: -1; flex-direction: row-reverse; }
  .pane { width: var(--board-width); display: flex; flex-direction: column; min-height: 0; background: var(--color-board); }
  .pane > :global(*) { flex: 1; min-height: 0; }
  /* floating: pane and tabs lie over the floor plan together, framed by a wall like a room; the rooms keep their width */
  .sidebar.floating.open {
    position: absolute; z-index: 4; top: var(--wall); bottom: var(--wall); right: var(--wall);
    box-shadow: 0 0 0 var(--wall) var(--color-wall), 0 12px 32px rgb(0 20 45 / 0.35); background: var(--color-wall);
  }
  .sidebar.floating.open.left { right: auto; left: var(--wall); }

  .rail { width: var(--rail-width); flex: none; display: flex; flex-direction: column; gap: 2px; }
  .tab {
    position: relative; width: 100%; display: flex; flex-direction: column; align-items: center; gap: 7px; padding: 10px 0 12px;
    border: 0; border-radius: 0 6px 6px 0; background: rgb(255 255 255 / 0.12); color: var(--color-plate-muted); font: inherit; cursor: pointer;
    transition: background var(--dur) var(--ease-out);
  }
  .left .tab { border-radius: 6px 0 0 6px; }
  /* hover lightens a tab that is not in view; the one in view stays as it is */
  .tab:hover:not(:disabled):not([aria-pressed="true"]) { background: rgb(255 255 255 / 0.22); color: var(--color-white); }
  .tab:focus-visible { outline: 3px solid var(--color-sky); outline-offset: -3px; }
  .tab:disabled { opacity: 0.4; cursor: not-allowed; }
  .tab[aria-pressed="true"] { background: var(--color-board); color: var(--color-ink); }
  .close {
    width: 100%; height: 30px; flex: none; display: flex; align-items: center; justify-content: center; margin-bottom: 4px; padding: 0;
    border: 0; background: transparent; color: var(--color-plate-muted); cursor: pointer; transition: color var(--dur) var(--ease-out);
  }
  .close:hover { color: var(--color-white); }
  .close:focus-visible { outline: 3px solid var(--color-sky); outline-offset: -3px; }
  .title { writing-mode: vertical-rl; font-size: 12px; font-weight: 700; line-height: 1; white-space: nowrap; }
  .count {
    position: absolute; top: -5px; right: -6px; z-index: 1; min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box; border-radius: 8px;
    font-size: 10px; font-weight: 700; line-height: 16px; text-align: center; font-variant-numeric: tabular-nums;
    background: var(--color-paper); color: var(--color-ink); box-shadow: 0 0 0 1.5px var(--color-wall);
  }
  .left .count { right: auto; left: -6px; }
  /* the colours they have in the rooms: the yellow note of the board, the orange flag of the task board */
  .is-board .count { background: var(--color-accent); color: #003869; }
  .is-tasks .count { background: var(--color-signal); color: var(--color-signal-on); }

  /* closed: out of the flow, so the rooms keep their width; inside the building at the end of the corridor, as wide as
     the open row of tabs and as high as the corridor between the rooms' walls, icons only, the tabs on the corridor */
  .sidebar:not(.open) { position: absolute; top: 0; bottom: 0; right: var(--wall); width: 0; }
  .sidebar.left:not(.open) { right: auto; left: var(--wall); }
  .sidebar:not(.open) .rail {
    position: absolute; right: 0; top: var(--corridor-top, 50%); height: var(--corridor-height, auto); transform: var(--corridor-shift, none);
    justify-content: space-evenly; gap: 0; background: var(--color-wall);
  }
  .sidebar:not(.open):not([style*="--corridor-top"]) .rail { --corridor-shift: translateY(-50%); }
  .sidebar.left:not(.open) .rail { right: auto; left: 0; }
  .sidebar.left:not(.open) .tab { padding: 4px var(--wall) 4px 0; }
  /* there only the icons, spread evenly along the corridor's width; hover brightens one and lifts it a little */
  /* the outer wall beside it looks part of the toolbar: the icons sit in the middle of both together */
  .sidebar:not(.open) .tab { padding: 4px 0 4px var(--wall); border-radius: 0; background: transparent; transition: color var(--dur) var(--ease-out), transform var(--dur) var(--ease-out); }
  .sidebar:not(.open) .tab:hover:not(:disabled) { background: transparent; color: var(--color-white); transform: scale(1.18); }
  .sidebar:not(.open) .count { top: -3px; }
</style>
