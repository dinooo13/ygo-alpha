<script setup lang="ts">
import type { CardArtwork } from '~~/shared/artwork'

/**
 * Thumbnails of a card's artworks to choose one from (ADR 0041), for cards
 * with several. `artworks` has the standard one first; the model is the picked
 * id, `null` for the standard one.
 *
 * Buttons, not radios: arrow keys would pick every artwork they pass, and in
 * the inventory each pick is saved.
 */
const props = defineProps<{
  artworks: CardArtwork[]
  /** The group's accessible name. */
  label: string
  modelValue: number | null
}>()

// Every click counts, also on the artwork that is shown: `defineModel` would
// keep that one to itself.
const emit = defineEmits<{ 'update:modelValue': [id: number | null] }>()

const { artworkName } = useArtworkName(() => props.artworks)

// An artwork the catalog no longer lists shows the standard one.
const shown = computed(() => (props.artworks.find(artwork => artwork.id === props.modelValue) ?? props.artworks[0])?.id)
</script>

<template>
  <div
    role="group"
    :aria-label="label"
    class="flex flex-wrap gap-2"
    data-testid="artwork-picker"
  >
    <button
      v-for="(artwork, index) in artworks"
      :key="artwork.id"
      type="button"
      :aria-pressed="artwork.id === shown"
      :aria-label="artworkName(artwork.id)"
      :title="artworkName(artwork.id)"
      class="relative size-11 cursor-pointer overflow-hidden rounded-md bg-elevated ring-1 ring-accented transition-shadow hover:ring-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus aria-pressed:ring-2 aria-pressed:ring-primary"
      @click="emit('update:modelValue', index === 0 ? null : artwork.id)"
    >
      <CardArtworkThumbnail
        :artwork="artwork"
        class="size-full"
      >
        {{ index + 1 }}
      </CardArtworkThumbnail>
      <span
        v-if="artwork.id === shown"
        class="absolute end-0 bottom-0 grid size-4 place-items-center rounded-tl-md bg-primary text-inverted"
        aria-hidden="true"
      >
        <UIcon
          name="i-lucide-check"
          class="size-3"
        />
      </span>
    </button>
  </div>
</template>
