<script setup lang="ts">
/**
 * The icon in front of a card's Level, Rank or Link rating (#199): a filled
 * star for Level and Rank, as on the card frame, and the link icon for Link.
 * Lucide has no filled star and `UIcon` paints a CSS mask, so the star is
 * Lucide's own path as inline SVG, filled. Size and color come from the
 * caller (`size-3 text-secondary`). Decorative: the label next to it says
 * the word.
 */
import type { CardLevelKind } from '~/utils/card-level'

defineProps<{ kind: CardLevelKind }>()
</script>

<template>
  <UIcon
    v-if="kind === 'link'"
    name="i-lucide-link"
    class="shrink-0"
    aria-hidden="true"
  />
  <svg
    v-else
    viewBox="0 0 24 24"
    class="shrink-0"
    fill="currentColor"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z" />
  </svg>
</template>
