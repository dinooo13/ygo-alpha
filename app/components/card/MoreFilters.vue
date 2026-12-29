<script setup lang="ts">
/**
 * "Mehr Filter": the filters that don't fit the bar, in a popover, with the
 * number of the active ones on its button. Shared by the catalog and the
 * inventory (#239); the default slot holds the fields.
 */
defineProps<{
  /** How many of the filters inside are set. */
  active: number
  buttonClass?: string
}>()

const { t, n } = useI18n()
const count = useCount()
</script>

<template>
  <UPopover :content="{ align: 'start', collisionPadding: 16 }">
    <UButton
      icon="i-lucide-sliders-horizontal"
      color="neutral"
      :variant="active > 0 ? 'subtle' : 'outline'"
      :aria-label="active > 0 ? count('card.moreFilters.active', active) : t('card.moreFilters.label')"
      :class="buttonClass"
      data-testid="more-filters"
    >
      {{ t('card.moreFilters.label') }}
      <UBadge
        v-if="active > 0"
        size="sm"
        class="tabular-nums"
        :label="n(active, 'integer')"
      />
    </UButton>
    <template #content>
      <div
        class="max-h-(--reka-popper-available-height) w-80 max-w-[calc(100vw-2rem)] space-y-4 overflow-y-auto p-4"
        role="group"
        :aria-label="t('card.moreFilters.label')"
      >
        <slot />
      </div>
    </template>
  </UPopover>
</template>
