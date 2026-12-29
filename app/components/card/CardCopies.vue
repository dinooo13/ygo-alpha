<script setup lang="ts">
/**
 * A deck row's card, shown as often as it is in the deck (#237): the copies
 * overlap sideways with a little shadow, the last one in front and complete.
 *
 * - At most `MAX_SHOWN_COPIES` images, so a row stays as high as with one card.
 *   With more copies, the front one carries the number.
 * - Decorative on top of the row's own count: only the front card has the name
 *   and can be enlarged, the others are hidden from screen readers.
 * - Needs a `@container` around the list. In a narrow one the copies sit closer
 *   and always take the width of three: names have little room there, and one
 *   that wraps as the count changes would move the stepper under the finger.
 */
const MAX_SHOWN_COPIES = 3

const props = defineProps<{
  quantity: number
  alt: string
  src?: string | null
  srcLarge?: string | null
  srcDe?: string | null
  enlargeable?: boolean
}>()

const copiesBehind = computed(() => Math.max(0, Math.min(props.quantity, MAX_SHOWN_COPIES) - 1))
</script>

<template>
  <div
    class="card-copies relative flex min-w-16 shrink-0 [--copy-step:0.75rem] @2xl:min-w-0 @2xl:[--copy-step:1.375rem]"
    data-testid="card-copies"
  >
    <CardThumb
      v-for="copy in copiesBehind"
      :key="copy"
      :src="src"
      :src-large="srcLarge"
      :src-de="srcDe"
      alt=""
      aria-hidden="true"
    />
    <div class="relative">
      <CardThumb
        :src="src"
        :src-large="srcLarge"
        :src-de="srcDe"
        :alt="alt"
        :enlargeable="enlargeable"
      />
      <span
        v-if="quantity > MAX_SHOWN_COPIES"
        class="pointer-events-none absolute right-0.5 bottom-0.5 rounded-sm bg-inverted px-1 font-numeric text-xs font-bold text-inverted tabular-nums"
        aria-hidden="true"
        data-testid="card-copies-count"
      >{{ quantity }}×</span>
    </div>
  </div>
</template>
