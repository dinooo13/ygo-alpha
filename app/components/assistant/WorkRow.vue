<script setup lang="ts">
// One quiet line of the work log (#203): a small icon, what was done, and what
// came out of it. While it runs, the icon spins and the label shimmers. With
// `expandable`, a click shows the default slot under the line. The text wraps
// as one, so a long label never cuts off its outcome on a phone (#125).
defineProps<{
  icon: string
  label: string
  /** The outcome after the label: "12 Karten", "Fehlgeschlagen". */
  outcome?: string
  busy?: boolean
  failed?: boolean
  expandable?: boolean
}>()

const { t } = useI18n()
const isOpen = ref(false)
const detailId = useId()
</script>

<template>
  <div>
    <component
      :is="expandable ? 'button' : 'div'"
      :type="expandable ? 'button' : undefined"
      :aria-expanded="expandable ? isOpen : undefined"
      :aria-controls="expandable ? detailId : undefined"
      class="flex max-w-full items-start gap-2.5 py-0.5 text-start text-sm leading-6 text-muted"
      :class="{ 'tap-area hover:text-default': expandable }"
      @click="expandable && (isOpen = !isOpen)"
    >
      <span class="flex h-6 shrink-0 items-center">
        <UIcon
          v-if="busy"
          name="i-lucide-loader-circle"
          class="size-4 animate-spin motion-reduce:animate-none"
        />
        <UIcon
          v-else
          :name="icon"
          class="size-4"
          :class="{ 'text-error': failed }"
        />
      </span>
      <span class="min-w-0 wrap-break-word">
        <UChatShimmer
          v-if="busy"
          :text="label"
          data-testid="assistant-work-label"
        />
        <span
          v-else
          data-testid="assistant-work-label"
        >{{ label }}</span>
        <span
          v-if="busy"
          class="sr-only"
        >{{ ` (${t('assistant.work.running')})` }}</span>
        <template v-else-if="outcome">
          {{ ' · ' }}<span
            data-testid="assistant-work-outcome"
            class="whitespace-nowrap tabular-nums"
            :class="{ 'text-error': failed }"
          >{{ outcome }}</span>
        </template>
        <UIcon
          v-if="expandable"
          name="i-lucide-chevron-right"
          class="ms-1 inline-block size-3.5 align-[-0.15em] motion-safe:transition-transform"
          :class="{ 'rotate-90': isOpen }"
        />
      </span>
    </component>
    <div
      v-if="expandable"
      v-show="isOpen"
      :id="detailId"
      class="ms-6.5 pt-1 pb-2 text-sm leading-6 wrap-break-word text-muted"
    >
      <slot />
    </div>
  </div>
</template>
