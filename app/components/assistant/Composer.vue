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
  /** The thread waits for a turn it doesn't stream: the next message can be written, not sent, and there is nothing to stop. */
  waiting?: boolean
  /** The user's usage budget (#203); while it blocks, only a running turn can still be stopped. */
  usage?: AssistantUsage | null
  /** The start page creates the conversation this message is for: everything waits. */
  starting?: boolean
  /** Keeps the text and photos after `send`: the start page moves on to the new conversation, or stays with the draft when that fails. */
  keepDraft?: boolean
  /** Why the message couldn't be sent, shown in the card. */
  error?: string
}>(), {
  status: 'ready',
  cancelling: false,
  waiting: false,
  usage: null,
  starting: false,
  keepDraft: false,
  error: '',
})

const emit = defineEmits<{
  send: [payload: AssistantDraft]
  stop: []
  refreshUsage: []
}>()

const { t } = useI18n()
const hintId = useId()

const prompt = useTemplateRef<{ textareaRef?: HTMLTextAreaElement | null }>('prompt')
const text = ref('')
const images = ref<string[]>([])
const errorMessage = ref('')
const isProcessingImage = ref(false)
const cameraInput = ref<HTMLInputElement | null>(null)
const galleryInput = ref<HTMLInputElement | null>(null)

const isBlocked = computed(() => props.usage?.blocked === true)
const isBusy = computed(() => props.starting || props.cancelling || props.waiting || props.status === 'submitted' || props.status === 'streaming')

// A touch device (phone/tablet) gets a dedicated camera button *and* a
// gallery one — `capture` on the camera input opens the camera directly,
// which would otherwise make an already-taken photo unreachable (#11). A
// mouse/trackpad device has no camera to jump to in the first place, so
// both inputs would just open the same file picker — show only one there.
// Only known after mounting: the start page's first render has to be the
// server's, which can't tell.
const isTouchDevice = ref(false)
onMounted(() => {
  isTouchDevice.value = navigator.maxTouchPoints > 0
})
const galleryLabel = computed(() => isTouchDevice.value ? t('assistant.composer.fromGallery') : t('assistant.composer.addPhoto'))

const shownError = computed(() => errorMessage.value || props.error)
const hasHeader = computed(() => isBlocked.value || images.value.length > 0 || shownError.value !== '')

const totalImageBytes = computed(() => images.value.reduce((sum, image) => sum + image.length, 0))
const hasDraft = computed(() => text.value.trim() !== '' || images.value.length > 0)
const canSend = computed(() => !isBusy.value && !isBlocked.value && !isProcessingImage.value && hasDraft.value)
const canAddImage = computed(() => !isBusy.value && !isBlocked.value && images.value.length < ASSISTANT_MESSAGE_IMAGES_MAX)

// After an error the button stays "Senden": the retry is in the thread, next to the error.
const submitStatus = computed<ChatStatus>(() => {
  if (props.cancelling) {
    return 'streaming'
  }
  return props.status === 'error' ? 'ready' : props.status
})

const submitLabel = computed(() => {
  if (props.starting) {
    return t('assistant.composer.sending')
  }
  switch (submitStatus.value) {
    case 'submitted':
    case 'streaming':
      return props.cancelling ? t('assistant.composer.cancelling') : t('common.cancel')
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
  errorMessage.value = ''
  if (!props.keepDraft) {
    text.value = ''
    images.value = []
  }
}

/** Puts back a message that wasn't sent, before anything written since. */
function restoreDraft(draft: AssistantDraft) {
  text.value = [draft.text, text.value].filter(part => part.trim() !== '').join('\n\n')
  images.value = [...draft.files.map(file => file.url), ...images.value].slice(0, ASSISTANT_MESSAGE_IMAGES_MAX)
}

function focus() {
  prompt.value?.textareaRef?.focus()
}

defineExpose({ restoreDraft, focus, send: onSend, text: () => text.value.trim() })

// On the start page the field is in the server's HTML. What was typed there
// while the page still loaded is taken out before hydration, which expects an
// empty field, and put back right after it. Not in `onMounted`: that waits for
// the whole page, and what is typed or sent until then would lack this text.
const serverField = import.meta.client && useNuxtApp().isHydrating
  ? document.querySelector<HTMLTextAreaElement>('[data-assistant-composer] textarea')
  : null
const typedEarly = serverField?.value ?? ''
if (serverField && typedEarly !== '') {
  serverField.value = ''
  queueMicrotask(() => {
    text.value = typedEarly
  })
}

/** The button in its "Senden" state: sends even a message of photos only (Enter needs text). */
function onSubmitClick(event: MouseEvent) {
  event.preventDefault()
  onSend()
}
</script>

<template>
  <div
    class="pt-2"
    data-assistant-composer
  >
    <!-- Enter sends, Shift+Enter adds a line (UChatPrompt). The field stays
         usable while an answer streams, so the next message can be written;
         sending waits until the turn is over. -->
    <UChatPrompt
      ref="prompt"
      v-model="text"
      :placeholder="t('assistant.composer.placeholder')"
      :aria-label="t('assistant.composer.label')"
      :aria-describedby="hintId"
      :rows="1"
      :maxrows="8"
      autoresize
      :autofocus="false"
      :disabled="isBlocked || starting"
      :ui="{ header: hasHeader ? 'flex-col items-stretch gap-2.5' : 'sr-only' }"
      @submit="onSend"
    >
      <!-- Always there for the notice's live region; `sr-only` takes up no space. -->
      <template #header>
        <AssistantUsageNotice
          :usage="usage"
          class="-mx-3 border-b border-default px-4 pb-2.5"
        />
        <ul
          v-if="images.length > 0"
          class="flex flex-wrap gap-1.5 px-1 pt-1 sm:gap-2.5"
        >
          <li
            v-for="(image, index) in images"
            :key="index"
            class="relative"
          >
            <img
              :src="image"
              :alt="t('assistant.thread.photo', { index: index + 1 })"
              class="size-12 rounded-lg object-cover ring-1 ring-default sm:size-14"
            >
            <UTooltip :text="t('assistant.composer.removeImage', { index: index + 1 })">
              <UButton
                icon="i-lucide-x"
                size="xs"
                color="neutral"
                variant="ghost"
                class="absolute -end-2 -top-2 rounded-full bg-default p-1 ring-1 ring-default hover:bg-elevated active:bg-elevated max-lg:after:absolute max-lg:after:-inset-2.5"
                :ui="{ leadingIcon: 'size-3.5' }"
                :aria-label="t('assistant.composer.removeImage', { index: index + 1 })"
                :disabled="starting"
                @click="removeImage(index)"
              />
            </UTooltip>
          </li>
        </ul>
        <p
          v-if="shownError"
          class="px-1 text-sm text-error"
          role="alert"
        >
          {{ shownError }}
        </p>
      </template>

      <template #footer>
        <!-- Pulled out by the buttons' own padding, so the icon stands under the text. -->
        <div class="-ms-1.5 flex items-center gap-1 lg:-ms-0.5">
          <template v-if="isTouchDevice">
            <input
              ref="cameraInput"
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              class="hidden"
              :aria-label="t('assistant.composer.takePhoto')"
              @change="onFilesSelected"
            >
            <UTooltip :text="t('assistant.composer.takePhoto')">
              <UButton
                icon="i-lucide-camera"
                color="neutral"
                variant="ghost"
                class="tap-target text-muted"
                :aria-label="t('assistant.composer.takePhoto')"
                :loading="isProcessingImage"
                :disabled="!canAddImage"
                @click="cameraInput?.click()"
              />
            </UTooltip>
          </template>

          <input
            ref="galleryInput"
            type="file"
            accept="image/*"
            multiple
            class="hidden"
            :aria-label="galleryLabel"
            @change="onFilesSelected"
          >
          <UTooltip :text="galleryLabel">
            <UButton
              :icon="isTouchDevice ? 'i-lucide-images' : 'i-lucide-image'"
              color="neutral"
              variant="ghost"
              class="tap-target text-muted"
              :aria-label="galleryLabel"
              :loading="isProcessingImage"
              :disabled="!canAddImage"
              @click="galleryInput?.click()"
            />
          </UTooltip>
        </div>

        <div class="flex items-center gap-1.5">
          <AssistantUsageMeter
            :usage="usage"
            @open="emit('refreshUsage')"
          />
          <UTooltip :text="submitLabel">
            <UChatPromptSubmit
              :status="submitStatus"
              icon="i-lucide-arrow-up"
              streaming-variant="solid"
              submitted-variant="solid"
              :aria-label="submitLabel"
              :disabled="!canSend"
              :loading="cancelling || starting"
              class="tap-target shrink-0 rounded-full"
              @click="onSubmitClick"
              @stop="emit('stop')"
            >
              <!-- A filled square: Lucide's icons are outlines. -->
              <template
                v-if="submitStatus !== 'ready' && !cancelling"
                #leading
              >
                <span class="grid size-5 place-items-center">
                  <span class="size-3 rounded-xs bg-current" />
                </span>
              </template>
            </UChatPromptSubmit>
          </UTooltip>
        </div>
      </template>
    </UChatPrompt>

    <p
      :id="hintId"
      class="mt-2 px-4 text-xs text-muted max-sm:hidden"
    >
      {{ t('assistant.composer.hint') }}
    </p>
  </div>
</template>
