<script setup lang="ts">
// A message's actions (#203), in one row under it: copy, and regenerate on the
// last answer. The row shows on hover and keyboard focus, and always on touch
// (`chatMessage.slots.actions` in app.config.ts); it keeps its height, so
// nothing moves.
const props = defineProps<{
  /** What "copy" copies; without text there is nothing to copy. */
  text: string
  canRegenerate?: boolean
}>()

const emit = defineEmits<{ regenerate: [] }>()

const COPIED_MS = 2000

const { t } = useI18n()
const toast = useToast()

const isCopied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

async function copy() {
  try {
    await navigator.clipboard.writeText(props.text)
  }
  catch {
    toast.add({ title: t('assistant.thread.copyFailed'), color: 'error' })
    return
  }
  isCopied.value = true
  clearTimeout(timer)
  timer = setTimeout(() => {
    isCopied.value = false
  }, COPIED_MS)
}

onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div class="flex min-h-7 items-center max-lg:min-h-11">
    <UTooltip
      v-if="text !== ''"
      :text="isCopied ? t('assistant.thread.copied') : t('assistant.thread.copy')"
    >
      <UButton
        :icon="isCopied ? 'i-lucide-check' : 'i-lucide-copy'"
        color="neutral"
        variant="ghost"
        size="sm"
        class="tap-target text-muted"
        :aria-label="isCopied ? t('assistant.thread.copied') : t('assistant.thread.copy')"
        @click="copy"
      />
    </UTooltip>
    <UTooltip
      v-if="canRegenerate"
      :text="t('assistant.thread.regenerate')"
    >
      <UButton
        icon="i-lucide-refresh-cw"
        color="neutral"
        variant="ghost"
        size="sm"
        class="tap-target text-muted"
        :aria-label="t('assistant.thread.regenerate')"
        @click="emit('regenerate')"
      />
    </UTooltip>
  </div>
</template>
