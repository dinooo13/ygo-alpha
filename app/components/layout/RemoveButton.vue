<script setup lang="ts">
/**
 * Removes something from a list (#199): a red ghost trash icon with a
 * tooltip, the same on every page. Icon only, so `label` says what goes
 * ("… entfernen") and becomes the aria-label. Give it the `size` of the
 * row's other buttons. "×" is for closing a dialog or clearing a field, and
 * a menu's "Entfernen" stays a menu item.
 */

// The tooltip renders no element of its own: a parent's class and listeners
// go to the button.
defineOptions({ inheritAttrs: false })

withDefaults(defineProps<{
  /** The aria-label, naming what is removed. */
  label: string
  size?: 'xs' | 'sm' | 'md'
  /** The tooltip, "Entfernen" unless given. */
  tooltip?: string
}>(), {
  size: 'xs',
  tooltip: undefined,
})

const { t } = useI18n()
</script>

<template>
  <UTooltip :text="tooltip ?? t('common.remove')">
    <UButton
      icon="i-lucide-trash-2"
      color="error"
      variant="ghost"
      :size="size"
      :aria-label="label"
      v-bind="$attrs"
      class="tap-target"
    />
  </UTooltip>
</template>
