<script setup lang="ts">
/** The frame of a dashboard widget (#240): a heading, a link to the whole list and the content. */
defineProps<{
  title: string
  link: { label: string, to: string }
}>()

const headingId = useId()
</script>

<template>
  <section
    :aria-labelledby="headingId"
    class="panel flex min-w-0 flex-col p-5"
  >
    <div class="mb-2 flex items-baseline justify-between gap-3">
      <h2
        :id="headingId"
        class="min-w-0 text-sm font-semibold text-highlighted"
      >
        {{ title }}
      </h2>
      <NuxtLink
        :to="link.to"
        class="tap-area shrink-0 rounded-sm text-sm font-medium text-primary hover:underline"
      >
        {{ link.label }}
      </NuxtLink>
    </div>
    <slot />
  </section>
</template>
