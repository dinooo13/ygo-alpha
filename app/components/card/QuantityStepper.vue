<script setup lang="ts">
/**
 * The shared − / input / + control for a card quantity: the inventory's
 * detail panel (`InventoryOwnedCardEditor`), the add dialog
 * (`InventoryAddToInventoryModal`), the deck editor rows and overlay, the
 * wishlist rows (#144) and the quick-entry review rows (#148).
 *
 * - − and + emit the value ∓ 1 and are disabled only at `min` / `max`
 *   (and with `disabled`).
 * - A typed value is emitted on `change` (Enter, Tab, blur) when it is a
 *   whole number within `min`…`max`; anything else snaps back to
 *   `modelValue`. So does a value the parent didn't take over (e.g. a
 *   cancelled removal at 0).
 * - The field is a text field for digits, not `type="number"`: browsers draw
 *   their own arrows in those, a second way to step next to − and + (#199).
 *   It keeps that type's `spinbutton` role and its up and down arrow keys.
 * - Callers don't disable it while they save (disabling a focused button
 *   would drop keyboard focus to the page): the inventory editor, the deck
 *   editor and the wishlist rows queue their writes (`useQueuedWrites`) and
 *   show the new value at once, so a quick "+ + +" sends 2, 3, 4 in order.
 *   `disabled` remains for callers that need it: the inventory editor, while
 *   some of an entry's copies become another product (ADR 0044).
 */
import { MAX_OWNED_QUANTITY } from '~~/shared/inventory'

const props = withDefaults(defineProps<{
  modelValue: number
  min?: number
  max?: number
  size?: 'xs' | 'sm' | 'md'
  inputLabel: string
  decreaseLabel: string
  increaseLabel: string
  disabled?: boolean
  name?: string
}>(), {
  min: 0,
  max: MAX_OWNED_QUANTITY,
  size: 'xs',
  disabled: false,
  name: undefined,
})

const emit = defineEmits<{
  'update:modelValue': [value: number]
}>()

const INPUT_WIDTH = { xs: 'w-12', sm: 'w-14', md: 'w-16' } as const

const inputUi = { base: 'text-center tabular-nums max-lg:min-h-11' }

function snapBack(input: HTMLInputElement) {
  const expected = String(props.modelValue)
  if (input.value !== expected) {
    input.value = expected
  }
}

/** The typed value, or null when it is not a whole number within `min`…`max`. */
function typedValue(input: HTMLInputElement): number | null {
  const value = parseWholeNumber(input.value)
  return value === null || value < props.min || value > props.max ? null : value
}

function commit(input: HTMLInputElement, value: number) {
  if (value !== props.modelValue) {
    emit('update:modelValue', value)
  }
  // Resets the field unless the parent took the value over right away (it
  // may ask first, or refuse). The element stays, so focus does too.
  nextTick(() => snapBack(input))
}

function onChange(event: Event) {
  const input = event.target as HTMLInputElement
  const value = typedValue(input)
  if (value === null) {
    snapBack(input)
    return
  }
  commit(input, value)
}

/** The arrow keys step from what is in the field, typed but not yet confirmed digits included. */
function onArrowKey(event: KeyboardEvent, delta: 1 | -1) {
  const input = event.target as HTMLInputElement
  const value = (typedValue(input) ?? props.modelValue) + delta
  commit(input, Math.min(props.max, Math.max(props.min, value)))
}
</script>

<template>
  <div class="flex shrink-0 items-center gap-1">
    <UButton
      icon="i-lucide-minus"
      color="neutral"
      variant="outline"
      :size="size"
      class="tap-target"
      :disabled="disabled || modelValue <= min"
      :aria-label="decreaseLabel"
      @click="emit('update:modelValue', modelValue - 1)"
    />
    <UInput
      :model-value="modelValue"
      type="text"
      inputmode="numeric"
      pattern="[0-9]*"
      autocomplete="off"
      role="spinbutton"
      :aria-valuenow="modelValue"
      :aria-valuemin="min"
      :aria-valuemax="max"
      :name="name"
      :size="size"
      :class="INPUT_WIDTH[size]"
      :ui="inputUi"
      :disabled="disabled"
      :aria-label="inputLabel"
      @change="onChange"
      @keydown.up.prevent="onArrowKey($event, 1)"
      @keydown.down.prevent="onArrowKey($event, -1)"
    />
    <UButton
      icon="i-lucide-plus"
      color="neutral"
      variant="outline"
      :size="size"
      class="tap-target"
      :disabled="disabled || modelValue >= max"
      :aria-label="increaseLabel"
      @click="emit('update:modelValue', modelValue + 1)"
    />
  </div>
</template>
