import type { CardArtwork } from '~~/shared/artwork'
import type { CardSetCode } from '~~/shared/printing'

/**
 * The set codes of a card with their listed rarities (ADR 0034) and its
 * artworks, the standard one first (ADR 0041), for the inventory's pickers
 * (`GET /api/catalog/cards/:id/printings`). Loaded on the client whenever
 * `cardId` changes. A failed load leaves both empty: they are optional, so the
 * printing picker then offers "set code unknown" and every rarity, and there
 * is no artwork picker.
 */
export function useCardPrintings(cardId: MaybeRefOrGetter<number | null | undefined>) {
  const setCodes = ref<CardSetCode[]>([])
  const artworks = ref<CardArtwork[]>([])
  const loading = ref(false)
  let latest = 0

  watch(() => toValue(cardId), async (id) => {
    const request = ++latest
    setCodes.value = []
    artworks.value = []
    if (import.meta.server || !id) {
      loading.value = false
      return
    }
    loading.value = true
    try {
      const response = await $fetch<{ items?: CardSetCode[], artworks?: CardArtwork[] }>(`/api/catalog/cards/${id}/printings`)
      if (request === latest) {
        // Anything but a list (an old cached answer) counts as no set codes.
        setCodes.value = Array.isArray(response?.items) ? response.items : []
        artworks.value = Array.isArray(response?.artworks) ? response.artworks : []
      }
    }
    catch {
      // Stays empty, see above.
    }
    finally {
      if (request === latest) {
        loading.value = false
      }
    }
  }, { immediate: true })

  return { setCodes, artworks, loading }
}
