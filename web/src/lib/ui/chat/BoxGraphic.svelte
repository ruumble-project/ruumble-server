<script lang="ts">
  // Ruumble in a box, drawn like the room's furniture (the cork board, the task board): an open cardboard box with a
  // speech bubble rising out of it. The symbol in the head of its page in the sidebar (#37).
  let { width = 32 }: { width?: number } = $props();
</script>

<svg class="box" width={width} height={width * (32 / 44)} viewBox="0 0 44 32" aria-hidden="true">
  <!-- the back flaps, open -->
  <path d="M8 14 L4 8 L20 8 L22 14 Z" class="flap" />
  <path d="M36 14 L40 8 L24 8 L22 14 Z" class="flap" />
  <!-- the speech bubble rising out of it -->
  <path d="M13 3.5 h18 a2 2 0 0 1 2 2 v8 a2 2 0 0 1 -2 2 h-9 l-3.5 3 v-3 h-5.5 a2 2 0 0 1 -2 -2 v-8 a2 2 0 0 1 2 -2 Z" class="bubble" />
  <line x1="16" y1="8" x2="28" y2="8" class="line" /><line x1="16" y1="11.5" x2="24" y2="11.5" class="line" />
  <!-- the box in front -->
  <rect x="8" y="14" width="28" height="16.5" rx="1" class="front" />
  <line x1="8" y1="18" x2="36" y2="18" class="seam" />
</svg>

<style>
  .box { display: block; overflow: visible; filter: drop-shadow(0 1px 1.5px rgb(0 0 0 / 0.18)); }
  .flap { fill: var(--color-cork-edge); stroke: var(--color-ink); stroke-width: 0.9; stroke-linejoin: round; }
  .front { fill: var(--color-cork); stroke: var(--color-ink); stroke-width: 0.9; }
  .seam { stroke: var(--color-cork-edge); stroke-width: 1.4; }
  .bubble { fill: var(--color-paper); stroke: var(--color-blue-500); stroke-width: 1; stroke-linejoin: round; }
  .line { stroke: var(--color-blue-500); stroke-width: 1.1; stroke-linecap: round; }
</style>
