import type { PrintingCardData } from '~/utils/printing-card/data'
import { readDrawing, storeDrawing } from '~/utils/printing-card/render-cache'

export interface PrintingDrawingRequest {
  /** `renderCacheKey`: a new key is a new picture. */
  key: string
  data: PrintingCardData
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
 * stays until the next one is ready, so switching printings doesn't flash the
 * standard image in between; a failure clears it.
 */
export function usePrintingDrawing(request: MaybeRefOrGetter<PrintingDrawingRequest | null>) {
  const drawing = shallowRef<{ url: string, setCode: string } | null>(null)
  const state = ref<'idle' | 'drawing' | 'drawn' | 'failed'>('idle')
  let controller: AbortController | undefined

  function show(next: { url: string, setCode: string } | null) {
    if (drawing.value) {
      URL.revokeObjectURL(drawing.value.url)
    }
    drawing.value = next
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
      show({ url, setCode: current.data.cardNumber })
      state.value = 'drawn'
    }
    catch {
      if (!signal.aborted) {
        show(null)
        state.value = 'failed'
      }
    }
  }

  watch(() => toValue(request)?.key, () => draw(), { immediate: true })

  onScopeDispose(() => {
    controller?.abort()
    show(null)
  })

  return { drawing, state, retry: () => draw(true) }
}
