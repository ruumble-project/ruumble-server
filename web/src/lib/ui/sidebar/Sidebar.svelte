<script lang="ts">
  // The sidebar (#37): the board, the task board and Ruumble in a box share one place beside the floor plan. A row of tabs
  // stands in the building's outer wall, always visible: narrow file tabs with an icon and a short title written down
  // the tab, and what waits on each (new posts, open requests, unread messages); a click shows that tab, a second click
  // (or its key, named in the tooltip) closes the sidebar. Docked it is a column beside
  // the floor plan, floating it lies over it (the board's view menu); the tabs stay in the wall either way, on the
  // side where the own room stays free (model/float.ts).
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
  const shown = $derived(!app.inCafeteria && tabs.some((x) => x.enabled));
</script>

{#if shown}
  <div class="sidebar" class:open={tab !== null} class:floating={app.boardFloating} class:left>
    {#if tab}
      <div class="pane">
        {#if tab === "tasks"}<TaskPanel {app} />{:else if tab === "board"}<BoardPanel {app} />{:else}<ChatPanel {app} />{/if}
      </div>
    {/if}
    <nav class="rail" aria-label={t().sidebar.label}>
      {#each tabs as x (x.id)}
        {@const Icon = x.id === "board" ? StickyNote : x.id === "tasks" ? Presentation : Inbox}
        {@const title = `${x.enabled || !x.why ? x.label : x.why} (${x.key.toUpperCase()})`}
        <button
          type="button" class="tab is-{x.id}" aria-pressed={tab === x.id} aria-label={x.label} {title} aria-keyshortcuts={x.key.toUpperCase()}
          disabled={!x.enabled} data-chat-button={x.id === "box" ? "" : undefined} onclick={() => app.showTab(x.id)}
        >
          <Icon size={15} strokeWidth={2.4} aria-hidden="true" />
          <span class="title" aria-hidden="true">{x.short}</span>
          {#if x.count}<span class="count" aria-hidden="true">{x.count > 99 ? "99+" : x.count}</span>{/if}
        </button>
      {/each}
    </nav>
  </div>
{/if}

<style>
  /* the row of tabs is part of the outer wall: as dark as the walls, the tab in view in the colour of the open pane */
  .sidebar { --rail-width: 26px; display: flex; gap: var(--wall); flex-shrink: 0; min-height: 0; }
  .sidebar.left { order: -1; flex-direction: row-reverse; }
  .pane { width: var(--board-width); display: flex; flex-direction: column; min-height: 0; background: var(--color-board); }
  .pane > :global(*) { flex: 1; min-height: 0; }
  /* floating: the pane lies over the floor plan, next to the tabs, framed by a wall like a room */
  .floating .pane {
    position: absolute; z-index: 4; top: var(--wall); bottom: var(--wall); right: calc(var(--rail-width) + 2 * var(--wall));
    box-shadow: 0 0 0 var(--wall) var(--color-wall), 0 12px 32px rgb(0 20 45 / 0.35);
  }
  .floating.left .pane { right: auto; left: calc(var(--rail-width) + 2 * var(--wall)); }

  /* file tabs on the wall: rounded on the outside, the one in view reaches over the wall into the pane beside it */
  .rail { width: var(--rail-width); flex: none; display: flex; flex-direction: column; gap: 4px; padding-top: 2px; }
  .tab {
    position: relative; width: 100%; display: flex; flex-direction: column; align-items: center; gap: 7px; padding: 8px 0 10px;
    border: 0; border-radius: 0 6px 6px 0; background: rgb(255 255 255 / 0.1); color: var(--color-plate-muted); font: inherit; cursor: pointer;
    transition: background var(--dur) var(--ease-out);
  }
  .left .tab { border-radius: 6px 0 0 6px; }
  .tab:hover:not(:disabled) { background: rgb(255 255 255 / 0.2); color: var(--color-white); }
  .tab:focus-visible { outline: 3px solid var(--color-sky); outline-offset: -3px; }
  .tab:disabled { opacity: 0.4; cursor: not-allowed; }
  .tab[aria-pressed="true"] { width: calc(100% + var(--wall)); margin-left: calc(-1 * var(--wall)); padding-left: var(--wall); background: var(--color-board); color: var(--color-ink); }
  .left .tab[aria-pressed="true"] { margin-left: 0; padding-left: 0; padding-right: var(--wall); }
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
</style>
