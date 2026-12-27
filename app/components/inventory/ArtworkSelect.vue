<script setup lang="ts">
import type { CardArtwork } from '~~/shared/artwork'

/**
 * The artwork of an owned stack (ADR 0041) as one button with its thumbnail;
 * the card's artworks open in a popover. For the copies in the card's detail
 * panel, where the thumbnails of every row would take too much room.
 */
const props = defineProps<{
  /** The card's artworks, the standard one first. */
  artworks: CardArtwork[]
  /** The stack's label, for the accessible names. */
  label: string
  modelValue: number | null
}>()

const emit = defineEmits<{ 'update:modelValue': [id: number | null] }>()

const { t } = useI18n()
const { artworkName } = useArtworkName(() => props.artworks)

const open = ref(false)
const shown = computed(() => props.artworks.find(artwork => artwork.id === props.modelValue) ?? props.artworks[0]!)
const groupLabel = computed(() => t('inventory.artwork.for', { label: props.label }))

function pick(id: number | null) {
  open.value = false
  emit('update:modelValue', id)
}
</script>

<template>
  <div>
    <UPopover
      v-model:open="open"
      :content="{ align: 'start' }"
    >
      <UButton
        data-artwork-select
        color="neutral"
        variant="outline"
        size="sm"
        class="tap-target max-w-full"
        trailing-icon="i-lucide-chevron-down"
        :label="artworkName(shown.id)"
        :aria-label="`${groupLabel}, ${artworkName(shown.id)}`"
      >
        <template #leading>
          <CardArtworkThumbnail
            :artwork="shown"
            class="size-6 rounded-sm"
          />
        </template>
      </UButton>
      <template #content>
        <!-- Five thumbnails a line. -->
        <CardArtworkPicker
          :model-value="modelValue"
          :artworks="artworks"
          :label="groupLabel"
          class="max-w-[17.25rem] p-3"
          @update:model-value="pick"
        />
      </template>
    </UPopover>
  </div>
</template>
