<script setup lang="ts">
/**
 * "Teilen" with the resource's visibility on it (#198): the state is part of
 * the action that changes it, not a badge that looks like a button. From `xl`
 * the button reads "Teilen · Öffentlich"; below `xl` a muted state icon
 * stands in for the words, which stay for screen readers, so the accessible
 * name is always "Teilen · <state>". `disabled` and `@click` fall through to
 * the `UButton`.
 */
import type { Visibility } from '~~/shared/sharing'

const props = defineProps<{
  label: string
  /** Null when the state is unknown (then it reads plain "Teilen"). */
  visibility: Visibility | null
}>()

// A literal map, so the icon bundle scan finds every name.
const ICONS: Record<Visibility, string> = {
  private: 'i-lucide-lock',
  link: 'i-lucide-link',
  public: 'i-lucide-globe',
}

const { t } = useI18n()

const state = computed(() => (props.visibility ? t(`sharing.visibility.${props.visibility}.label`) : ''))
const name = computed(() => (state.value ? `${props.label} · ${state.value}` : props.label))
</script>

<template>
  <UButton
    icon="i-lucide-share-2"
    color="neutral"
    variant="outline"
    class="tap-target"
    :title="name"
    :data-visibility="visibility ?? undefined"
  >
    <!-- One inline run: "Teilen" and " · Öffentlich" on separate lines would
         lose the space between them. -->
    <span>{{ label }}<span v-if="state" class="text-muted max-xl:sr-only"> · {{ state }}</span></span>
    <UIcon
      v-if="visibility"
      :name="ICONS[visibility]"
      class="size-4 shrink-0 text-muted xl:hidden"
      aria-hidden="true"
      data-testid="share-visibility-icon"
    />
  </UButton>
</template>
