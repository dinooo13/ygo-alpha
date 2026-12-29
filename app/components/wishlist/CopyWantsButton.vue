<script setup lang="ts">
/**
 * "Cardmarket-Wants kopieren" (#241): puts the wishlist on the clipboard as
 * the text Cardmarket's wants lists take (`cardmarketWantsText`). The list
 * shows one page at a time, so the server is asked for every entry `q`
 * matches.
 */
import { CARDMARKET_WANTS_LIST_MAX, cardmarketWantsText } from '~~/shared/cardmarket'
import type { WishlistWantsResponse } from '~~/shared/sharing'

const props = defineProps<{
  /** The active search; empty copies the whole wishlist. */
  q: string
  /** Awaited before reading, so a row's quantity still being saved is copied as shown. */
  settled: () => Promise<void>
}>()

const COPIED_MS = 2000

const { t, n } = useI18n()
const count = useCount()
const toast = useToast()
const apiError = useApiError()

// Shown as `aria-busy`, not `loading`: that disables the button, and the
// keyboard focus would go.
const isCopying = ref(false)
const isCopied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

/**
 * Safari only lets a click write to the clipboard at once, not after a
 * request: the text goes in as a promise there. Browsers without
 * `ClipboardItem` get it when it is ready.
 */
async function writeWhenReady(text: Promise<string>) {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    // First, so a missing `clipboard` (plain http) can't leave the promise unhandled.
    const value = await text
    await navigator.clipboard.writeText(value)
    return
  }
  const blob = text.then(value => new Blob([value], { type: 'text/plain' }))
  // The browser may give up without waiting for it.
  blob.catch(() => {})
  await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
}

async function copy() {
  if (isCopying.value) {
    return
  }
  isCopying.value = true
  let entries: number | null = null
  let loadError: unknown = null
  const q = props.q || undefined
  const text = props.settled()
    .then(() => $fetch<WishlistWantsResponse>('/api/wishlist/wants', { query: { q } }))
    .then(({ items }) => {
      entries = items.length
      if (entries === 0) {
        // Emptied elsewhere: the clipboard keeps what it has.
        throw new Error('nothing to copy')
      }
      return cardmarketWantsText(items)
    }, (error) => {
      loadError = error
      throw error
    })

  try {
    await writeWhenReady(text)
  }
  catch {
    toast.add(loadError
      ? { title: apiError(loadError, 'wishlist.wants.loadFailed'), color: 'error' }
      : { title: t(entries === 0 ? 'wishlist.wants.nothing' : 'wishlist.wants.copyFailed'), color: entries === 0 ? 'warning' : 'error' })
    return
  }
  finally {
    isCopying.value = false
  }

  const copied = entries ?? 0
  const isTooLong = copied > CARDMARKET_WANTS_LIST_MAX
  toast.add({
    title: count('wishlist.wants.toast', copied),
    description: isTooLong
      ? t('wishlist.wants.tooMany', { max: n(CARDMARKET_WANTS_LIST_MAX, 'integer') })
      : t('wishlist.wants.toastHint'),
    icon: 'i-lucide-check',
    color: isTooLong ? 'warning' : 'success',
  })
  isCopied.value = true
  clearTimeout(timer)
  timer = setTimeout(() => {
    isCopied.value = false
  }, COPIED_MS)
}

onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <UButton
    :icon="isCopied ? 'i-lucide-check' : 'i-lucide-clipboard-copy'"
    color="neutral"
    variant="outline"
    class="tap-target"
    :ui="{ leadingIcon: isCopied ? 'text-success' : undefined }"
    :aria-busy="isCopying ? 'true' : undefined"
    data-testid="copy-wants"
    @click="copy"
  >
    <!-- The hidden `after` keeps the longer label's width: on phones a
         narrower "Kopiert!" would wrap back up and move the whole page. -->
    <span
      class="grid text-left after:invisible after:h-0 after:overflow-hidden after:content-[attr(data-width)]"
      :data-width="t('wishlist.wants.copy')"
    >{{ isCopied ? t('wishlist.wants.copied') : t('wishlist.wants.copy') }}</span>
  </UButton>
</template>
