<script setup lang="ts">
import type { CardArtwork } from '~~/shared/artwork'

/**
 * One of a card's artworks as a square thumbnail; the parent sets the size.
 * The small card image cropped to its artwork: our own copy of the artwork
 * (ADR 0038) has up to 600 KB, this one about 27.
 */
const props = defineProps<{
  artwork: CardArtwork
}>()

// The slot shows instead of a picture that fails to load.
const failed = ref(false)
watch(() => props.artwork.id, () => {
  failed.value = false
})
</script>

<template>
  <span
    class="relative block shrink-0 overflow-hidden"
    aria-hidden="true"
  >
    <span class="absolute inset-0 grid place-items-center text-xs text-muted">
      <slot />
    </span>
    <!-- The artwork takes the middle 3/4 of the card's width, below the name. -->
    <img
      v-if="artwork.imageUrlSmall && !failed"
      :src="artwork.imageUrlSmall"
      alt=""
      loading="lazy"
      decoding="async"
      class="absolute top-[-35%] left-[-16%] w-[132%] max-w-none"
      @error="failed = true"
    >
  </span>
</template>
