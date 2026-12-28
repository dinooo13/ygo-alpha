import type { CardEffect } from '~/utils/card-effect/pictures'
import type { RarityEffect } from '~/utils/card-effect/rarity-effect'
import type { PrintingCardData } from '~/utils/printing-card/data'
import { readDrawing, storeDrawing } from '~/utils/printing-card/render-cache'

export interface PrintingDrawingRequest {
  /** `renderCacheKey`: a new key is a new picture. */
  key: string
  data: PrintingCardData
  /** The look of the printing's rarity (ADR 0045); not part of the picture. */
  effect?: RarityEffect | null
}

export interface PrintingDrawing {
  url: string
  setCode: string
  /** Null for none, and until it is ready: the plain card shows first. */
  effect: CardEffect | null
}

// Without this the frame is empty for a moment when the picture changes.
// Rejects when the picture is broken.
async function decodeImage(url: string) {
  const image = new Image()
  image.src = url
  await image.decode()
}

/**
 * The picture of a printing (ADR 0038): from the browser cache, else drawn,
 * which loads the drawing library. Only the latest request counts. `drawing`
 * stays until the next one is ready, with its own effect, so switching printings
 * doesn't flash the standard image in between; a failure clears it.
 */
export function usePrintingDrawing(request: MaybeRefOrGetter<PrintingDrawingRequest | null>) {
  const drawing = shallowRef<PrintingDrawing | null>(null)
  const state = ref<'idle' | 'drawing' | 'drawn' | 'failed'>('idle')
  let controller: AbortController | undefined
  /** What the drawing on show was made from. */
  let shown: { key: string, blob: Blob } | null = null
  let releaseEffect: (() => void) | undefined

  function setEffect(effect: CardEffect | null, release?: () => void) {
    releaseEffect?.()
    releaseEffect = release
    if (drawing.value && drawing.value.effect !== effect) {
      drawing.value = { ...drawing.value, effect }
    }
  }

  function show(next: PrintingDrawing | null, from: typeof shown = null) {
    setEffect(null)
    if (drawing.value) {
      URL.revokeObjectURL(drawing.value.url)
    }
    drawing.value = next
    shown = from
  }

  /** The card is there without it, so a failure only leaves it plain. */
  async function addEffect({ key, data, effect }: PrintingDrawingRequest, blob: Blob, signal: AbortSignal) {
    // Never on the server; the condition keeps the library out of its bundle.
    if (!effect || !import.meta.client) {
      setEffect(null)
      return
    }
    try {
      const { cardEffectsSupported, prepareCardEffect } = await import('~/utils/card-effect/pictures')
      if (!cardEffectsSupported()) {
        return
      }
      const { effect: ready, release } = await prepareCardEffect({ key, data, effect, drawing: blob }, signal)
      if (signal.aborted) {
        release()
        return
      }
      setEffect(ready, release)
    }
    catch {
      if (!signal.aborted) {
        setEffect(null)
      }
    }
  }

  async function draw(retry = false) {
    controller?.abort()
    const current = toValue(request)
    if (!current) {
      show(null)
      state.value = 'idle'
      return
    }
    const { signal } = controller = new AbortController()
    if (!retry && shown?.key === current.key) {
      // The same picture, maybe in another rarity.
      state.value = 'drawn'
      await addEffect(current, shown.blob, signal)
      return
    }
    state.value = 'drawing'
    try {
      // The cached drawing may be what failed.
      let blob = retry ? null : await readDrawing(current.key)
      // The condition keeps the library out of the server bundle.
      if (!blob && import.meta.client) {
        const { renderPrintingCard } = await import('~/utils/printing-card/renderer')
        // The select's icon loads the same artwork. While its request hangs, the
        // browser holds back ours for the same URL.
        const data = retry ? { ...current.data, artwork: `${current.data.artwork}?retry=${Date.now()}` } : current.data
        blob = await renderPrintingCard(data, signal)
        void storeDrawing(current.key, blob)
      }
      if (!blob || signal.aborted) {
        return
      }
      const url = URL.createObjectURL(blob)
      try {
        await decodeImage(url)
        signal.throwIfAborted()
      }
      catch (error) {
        URL.revokeObjectURL(url)
        throw error
      }
      show({ url, setCode: current.data.cardNumber, effect: null }, { key: current.key, blob })
      state.value = 'drawn'
      await addEffect(current, blob, signal)
    }
    catch {
      if (!signal.aborted) {
        show(null)
        state.value = 'failed'
      }
    }
  }

  watch([() => toValue(request)?.key, () => toValue(request)?.effect], () => draw(), { immediate: true })

  onScopeDispose(() => {
    controller?.abort()
    show(null)
  })

  return { drawing, state, retry: () => draw(true) }
}
