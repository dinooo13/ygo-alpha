<script setup lang="ts">
/** What a dashboard widget says while it has no rows; it fills the panel's height. */
withDefaults(defineProps<{
  icon: string
  title: string
  description: string
  color?: 'neutral' | 'success'
}>(), {
  color: 'neutral',
})
</script>

<template>
  <div class="flex flex-1 flex-col items-center justify-center px-4 py-8 text-center">
    <span
      class="flex size-10 items-center justify-center rounded-full ring-1"
      :class="color === 'success' ? 'bg-success/10 text-success ring-success/25' : 'bg-primary/10 text-primary ring-primary/25'"
    >
      <UIcon
        :name="icon"
        class="size-5"
        aria-hidden="true"
      />
    </span>
    <p class="mt-3 text-sm font-medium text-highlighted">
      {{ title }}
    </p>
    <p class="mt-1 max-w-xs text-sm text-pretty text-muted">
      {{ description }}
    </p>
    <slot />
  </div>
</template>
