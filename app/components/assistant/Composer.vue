<script setup lang="ts">
import type { ChatStatus } from 'ai'
import {
  ASSISTANT_MESSAGE_IMAGES_MAX,
  ASSISTANT_MESSAGE_TEXT_MAX,
  ASSISTANT_MESSAGE_TOTAL_BYTES_MAX,
} from '~~/shared/assistant-chat'
import type { AssistantUsage } from '~~/shared/assistant-chat'
import type { AssistantDraft } from '~/composables/useAssistantChat'

const props = withDefaults(defineProps<{
  /** The chat's status (AI SDK): 'ready', 'submitted', 'streaming' or 'error'. */
  status?: ChatStatus
  /** "Abbrechen" was pressed and the stopped turn is being fetched again. */
  cancelling?: boolean
  /** The user's usage budget (#203); while it blocks, only a running turn can still be stopped. */
  usage?: AssistantUsage | null
}>(), {
  status: 'ready',
  cancelling: false,
  usage: null,
})

const emit = defineEmits<{
  send: [payload: AssistantDraft]
  stop: []
  retry: []
  refreshUsage: []
}>()

const { t } = useI18n()

const text = ref('')
const images = ref<string[]>([])
const errorMessage = ref('')
const isProcessingImage = ref(false)
const cameraInput = ref<HTMLInputElement | null>(null)
const galleryInput = ref<HTMLInputElement | null>(null)

const isBlocked = computed(() => props.usage?.blocked === true)
const isBusy = computed(() => props.cancelling || props.status === 'submitted' || props.status === 'streaming')

// A touch device (phone/tablet) gets a dedicated camera button *and* a
// gallery one — `capture` on the camera input opens the camera directly,
// which would otherwise make an already-taken photo unreachable (#11). A
// mouse/trackpad device has no camera to jump to in the first place, so
// both inputs would just open the same file picker — show only one there.
const isTouchDevice = ref(import.meta.client && navigator.maxTouchPoints > 0)
const galleryLabel = computed(() => isTouchDevice.value ? t('assistant.composer.fromGallery') : t('assistant.composer.addPhoto'))

const totalImageBytes = computed(() => images.value.reduce((sum, image) => sum + image.length, 0))
const hasDraft = computed(() => text.value.trim() !== '' || images.value.length > 0)
const canSend = computed(() => !isBusy.value && !isBlocked.value && !isProcessingImage.value && hasDraft.value)
const canAddImage = computed(() => !isBusy.value && !isBlocked.value && images.value.length < ASSISTANT_MESSAGE_IMAGES_MAX)

// After an error the button retries — unless there's a new message in the
// field, which it then sends, or the budget is used up (a disabled "Senden").
const submitStatus = computed<ChatStatus>(() => {
  if (props.cancelling) {
    return 'streaming'
  }
  return props.status === 'error' && (hasDraft.value || isBlocked.value) ? 'ready' : props.status
})

const submitLabel = computed(() => {
  switch (submitStatus.value) {
    case 'submitted':
    case 'streaming':
      return props.cancelling ? t('assistant.composer.cancelling') : t('common.cancel')
    case 'error':
      return t('assistant.composer.retry')
    default:
      return t('assistant.composer.send')
  }
})

// --- Images: max 6, resized client-side to ≤1280px JPEG q0.85 -------------

interface ImageSource {
  width: number
  height: number
  draw: (context: CanvasRenderingContext2D, width: number, height: number) => void
  dispose: () => void
}

/** Decodes `file` via `createImageBitmap` (honoring EXIF orientation so a
 * phone photo isn't resized sideways), falling back to a plain `<img>` +
 * `URL.createObjectURL` when `createImageBitmap` isn't available at all. */
async function loadImageSource(file: File): Promise<ImageSource> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (context, width, height) => context.drawImage(bitmap, 0, 0, width, height),
      dispose: () => bitmap.close(),
    }
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('image decode failed'))
      image.src = objectUrl
    })
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      draw: (context, width, height) => context.drawImage(image, 0, 0, width, height),
      dispose: () => URL.revokeObjectURL(objectUrl),
    }
  }
  catch (error) {
    URL.revokeObjectURL(objectUrl)
    throw error
  }
}

async function resizeImageToDataUrl(file: File): Promise<string> {
  const source = await loadImageSource(file)
  try {
    const maxEdge = 1280
    const scale = Math.min(1, maxEdge / Math.max(source.width, source.height))
    const width = Math.max(1, Math.round(source.width * scale))
    const height = Math.max(1, Math.round(source.height * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) {
      throw new Error('canvas 2d context unavailable')
    }
    source.draw(context, width, height)

    return canvas.toDataURL('image/jpeg', 0.85)
  }
  finally {
    source.dispose()
  }
}

async function onFilesSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length === 0) {
    return
  }

  errorMessage.value = ''
  const free = ASSISTANT_MESSAGE_IMAGES_MAX - images.value.length
  if (free <= 0) {
    errorMessage.value = t('assistant.composer.errors.tooManyImages', { max: ASSISTANT_MESSAGE_IMAGES_MAX })
    return
  }

  isProcessingImage.value = true
  try {
    for (const file of files.slice(0, free)) {
      const dataUrl = await resizeImageToDataUrl(file)
      if (totalImageBytes.value + dataUrl.length > ASSISTANT_MESSAGE_TOTAL_BYTES_MAX) {
        errorMessage.value = t('assistant.composer.errors.imagesTooLarge', { max: ASSISTANT_MESSAGE_TOTAL_BYTES_MAX / (1024 * 1024) })
        break
      }
      images.value = [...images.value, dataUrl]
    }
  }
  catch {
    errorMessage.value = t('assistant.composer.errors.imageFailed')
  }
  finally {
    isProcessingImage.value = false
  }
}

function removeImage(index: number) {
  images.value = images.value.filter((_, i) => i !== index)
}

// --- Send --------------------------------------------------------------------

function onSend() {
  if (!canSend.value) {
    return
  }
  const trimmed = text.value.trim()
  if (trimmed.length > ASSISTANT_MESSAGE_TEXT_MAX) {
    errorMessage.value = t('assistant.composer.errors.textTooLong', { max: ASSISTANT_MESSAGE_TEXT_MAX })
    return
  }

  // Resized photos are always JPEG (`resizeImageToDataUrl`).
  emit('send', { text: trimmed, files: images.value.map(url => ({ mediaType: 'image/jpeg', url })) })
  text.value = ''
  images.value = []
  errorMessage.value = ''
}

/** Puts back a message that wasn't sent, before anything written since. */
function restoreDraft(draft: AssistantDraft) {
  text.value = [draft.text, text.value].filter(part => part.trim() !== '').join('\n\n')
  images.value = [...draft.files.map(file => file.url), ...images.value].slice(0, ASSISTANT_MESSAGE_IMAGES_MAX)
}

defineExpose({ restoreDraft })

/** The button in its "Senden" state: sends even a message of photos only (Enter needs text). */
function onSubmitClick(event: MouseEvent) {
  event.preventDefault()
  onSend()
}
</script>

<template>
  <div class="border-t border-default p-3">
    <AssistantUsageNotice
      :usage="usage"
      class="mb-2.5"
    />

    <!-- Enter sends, Shift+Enter adds a line (UChatPrompt). The field stays
         usable while an answer streams, so the next message can be written;
         sending waits until the turn is over. -->
    <UChatPrompt
      v-model="text"
      :placeholder="t('assistant.composer.placeholder')"
      :aria-label="t('assistant.composer.label')"
      :rows="2"
      :maxrows="8"
      autoresize
      :autofocus="false"
      :disabled="isBlocked"
      :ui="{ footer: 'flex-wrap' }"
      @submit="onSend"
    >
      <template
        v-if="images.length > 0 || errorMessage"
        #header
      >
        <div class="flex w-full flex-col gap-2">
          <div
            v-if="images.length > 0"
            class="flex flex-wrap gap-2"
          >
            <div
              v-for="(image, index) in images"
              :key="index"
              class="relative"
            >
              <img
                :src="image"
                alt=""
                class="size-16 rounded-md object-cover"
              >
              <UButton
                icon="i-lucide-x"
                size="xs"
                color="neutral"
                variant="solid"
                class="absolute -top-1.5 -right-1.5 rounded-full"
                :aria-label="t('assistant.composer.removeImage', { index: index + 1 })"
                @click="removeImage(index)"
              />
            </div>
          </div>

          <p
            v-if="errorMessage"
            class="text-xs text-error"
          >
            {{ errorMessage }}
          </p>
        </div>
      </template>

      <template #footer>
        <div class="flex min-w-0 items-center gap-1.5">
          <input
            v-if="isTouchDevice"
            ref="cameraInput"
            type="file"
            accept="image/*"
            capture="environment"
            multiple
            class="hidden"
            :aria-label="t('assistant.composer.takePhoto')"
            @change="onFilesSelected"
          >
          <UButton
            v-if="isTouchDevice"
            icon="i-lucide-camera"
            color="neutral"
            variant="ghost"
            :aria-label="t('assistant.composer.takePhoto')"
            :loading="isProcessingImage"
            :disabled="!canAddImage"
            class="tap-target"
            @click="cameraInput?.click()"
          />

          <input
            ref="galleryInput"
            type="file"
            accept="image/*"
            multiple
            class="hidden"
            :aria-label="galleryLabel"
            @change="onFilesSelected"
          >
          <UButton
            :icon="isTouchDevice ? 'i-lucide-images' : 'i-lucide-image'"
            color="neutral"
            variant="ghost"
            :aria-label="galleryLabel"
            :loading="isProcessingImage"
            :disabled="!canAddImage"
            class="tap-target"
            @click="galleryInput?.click()"
          />
        </div>

        <!-- Wraps below the photo buttons when a phone has no room for a long label ("Erneut versuchen"). -->
        <div class="ms-auto flex items-center gap-1.5">
          <AssistantUsageMeter
            :usage="usage"
            @open="emit('refreshUsage')"
          />
          <UChatPromptSubmit
            :status="submitStatus"
            icon="i-lucide-send"
            :label="submitLabel"
            :aria-label="submitLabel"
            :disabled="!canSend"
            :loading="cancelling"
            class="shrink-0"
            @click="onSubmitClick"
            @stop="emit('stop')"
            @reload="emit('retry')"
          />
        </div>
      </template>
    </UChatPrompt>
  </div>
</template>
