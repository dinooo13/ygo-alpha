<script setup lang="ts">
/**
 * The image of the card detail overlay and the choice of a printing and an
 * artwork below it (ADR 0038, ADR 0041). The chosen printing is drawn in the
 * card language, with the chosen artwork.
 *
 * - The catalog offers all printings and the user's own, and a card's artworks
 *   if there are several. The inventory offers only what the user owns: each
 *   printing with the artwork picked for it. The deck editor offers nothing.
 * - It starts with the copies the overlay was opened from (an inventory row, a
 *   quick entry line), else with the owned ones with the most copies, else with
 *   the standard image.
 * - Without a printing to choose, and for a card we can't draw, only the
 *   artwork's image shows, and also when a drawing fails. Until a drawing is
 *   ready, the previous image stays.
 */
import type { CardFrame } from '~~/shared/card-frame'
import { printingLabel } from '~~/shared/printing'
import { rarityByKey } from '~~/shared/rarity'
import type { CardDetailVariant, CatalogCardDetail, OwnedPrinting } from '~/utils/card-detail'
import { canDrawPrintingCard, renderCacheKey, toPrintingCardData } from '~/utils/printing-card/data'

const props = defineProps<{
  /** The standard image. */
  src: string | null
  /** The card's name. */
  alt: string
  frame?: CardFrame
  pendulum?: boolean
  detail: CatalogCardDetail | null
  variant: CardDetailVariant
  /** What the caller knows of the printings; `inventory` offers these. */
  ownedPrintings: OwnedPrinting[]
}>()

const { t, te } = useI18n()
const { cardLocale } = useCardLocale()

type Owned = Omit<OwnedPrinting, 'focused'>

interface PrintingItem {
  value: string
  label: string
  description?: string
  setCode?: string
  /** Inventory only: the artwork of these copies. */
  artworkId: number | null
}

const STANDARD = '__standard__'

const images = computed(() => props.detail?.images ?? [])
const { pickedArtworkName } = useArtworkName(images)
const drawable = computed(() => props.detail !== null && canDrawPrintingCard(props.detail))

/** The picked artwork, or null for the standard one and one the catalog no longer lists. */
function pickedArtwork({ artworkId }: Owned): number | null {
  return images.value.slice(1).find(image => image.id === artworkId)?.id ?? null
}

/** The option that shows these copies. In the catalog, the artwork is a choice of its own. */
function itemValue(owned: Owned): string {
  const artwork = props.variant === 'inventory' ? pickedArtwork(owned) : null
  const printing = owned.setCode !== null && drawable.value ? `${owned.setCode}|${owned.rarity}` : null
  return printing === null && artwork === null ? STANDARD : [printing, artwork].filter(part => part !== null).join('|')
}

// What to start with first: the copies the overlay was opened from, then the
// detail's, in the server's order, then those added since. Copies with neither
// a set code nor an artwork only count when another entry has an artwork: then
// they stand for the standard one.
const known = computed(() => props.ownedPrintings.filter(owned => owned.setCode !== null || pickedArtwork(owned) !== null))
const focused = computed(() => {
  const toldApart = known.value.some(owned => pickedArtwork(owned) !== null)
  return (toldApart ? props.ownedPrintings : known.value).filter(owned => owned.focused)
})
const preferred = computed<Owned[]>(() => [...focused.value, ...props.detail?.ownedPrintings ?? [], ...known.value])

const printings = computed<PrintingItem[]>(() => {
  const { detail, variant } = props
  if (!detail || variant === 'deck' || (variant === 'catalog' && !drawable.value)) {
    return []
  }
  const own = (variant === 'inventory' ? props.ownedPrintings : preferred.value).map(owned => ({
    value: itemValue(owned),
    setCode: drawable.value ? owned.setCode : null,
    rarityKey: owned.rarity,
    rarity: null,
    setName: detail.printings.find(printing => printing.setCode === owned.setCode)?.setName,
    artworkId: variant === 'inventory' ? pickedArtwork(owned) : null,
  }))
  const listed = detail.printings.map(({ setCode, rarityKey = null, rarity, setName }) =>
    ({ value: itemValue({ setCode, rarity: rarityKey ?? rarity }), setCode, rarityKey, rarity, setName, artworkId: null }))
  // The user's own may have a rarity, or even a set code, that the catalog
  // doesn't list.
  const byValue = new Map<string, PrintingItem>()
  for (const { value, setCode, rarityKey, rarity, setName, artworkId } of variant === 'inventory' ? own : [...listed, ...own]) {
    if (value === STANDARD || byValue.has(value)) {
      continue
    }
    const artwork = pickedArtworkName(artworkId)
    byValue.set(value, setCode === null
      ? { value, label: artwork!, artworkId }
      : {
          value,
          label: printingLabel({ setCode, rarity: rarityKey }) ?? setCode,
          description: [rarityByKey(rarityKey)?.name ?? rarity, setName, artwork].filter(Boolean).join(' · '),
          setCode,
          artworkId,
        })
  }
  return [...byValue.values()]
})

// The preselection counts once per card, when its printings are there. Later
// edits of the inventory rows keep the selection, unless its printing is gone
// or it was the opened row's, whose printing or artwork changed.
const selection = ref(STANDARD)
const viewedArtwork = ref<number | null>(null)

/** Quick entry only knows the printing: an artwork the user already picked for it. */
function firstArtwork(first: Owned): number | null {
  const copies = first.artworkId === undefined
    ? props.detail?.ownedPrintings?.find(owned =>
        owned.setCode === first.setCode && owned.rarity === first.rarity && pickedArtwork(owned) !== null)
    : first
  return copies ? pickedArtwork(copies) : null
}

const focusedValue = computed(() => focused.value[0] ? itemValue(focused.value[0]) : null)

watch([() => props.detail, printings, focusedValue], ([detail, list, row], [oldDetail, oldList, oldRow]) => {
  const values = new Set([STANDARD, ...list.map(item => item.value)])
  const followsRow = row !== null && oldRow === selection.value && row !== oldRow
  if (detail !== oldDetail || !oldList?.length || !values.has(selection.value) || followsRow) {
    const first = props.variant === 'deck' ? undefined : preferred.value.find(owned => values.has(itemValue(owned)))
    selection.value = first ? itemValue(first) : STANDARD
    if (detail !== oldDetail) {
      viewedArtwork.value = first ? firstArtwork(first) : null
    }
  }
}, { immediate: true })

const selected = computed(() => printings.value.find(item => item.value === selection.value))
const artworkId = computed(() => props.variant === 'inventory' ? selected.value?.artworkId ?? null : viewedArtwork.value)

const items = computed(() => [
  { value: STANDARD, label: t('card.printing.standard'), avatar: { icon: 'i-lucide-image', alt: '' } },
  ...printings.value.map(item => ({
    ...item,
    avatar: { src: artworkUrl((props.variant === 'inventory' ? item.artworkId : viewedArtwork.value) ?? images.value[0]!.id), alt: '' },
  })),
])

// The scan of the artwork. Until the inventory rows are there, the caller's
// image, which shows the artwork the overlay was opened with.
const scan = computed(() => {
  if (props.variant === 'inventory' && props.ownedPrintings.length === 0) {
    return props.src
  }
  const image = images.value.find(({ id }) => id === artworkId.value) ?? images.value[0]
  return image?.imageUrl ?? (artworkId.value === null ? props.src : image?.imageUrlSmall ?? null)
})

// A message in the card language, which may differ from the interface's.
function cardLabel(key: string): string | null {
  const locale = cardLocale.value
  return te(key, locale) ? t(key, {}, { locale }) : null
}

const request = computed(() => {
  const setCode = selected.value?.setCode
  const data = props.detail && setCode
    ? toPrintingCardData(props.detail, { setCode, artworkId: artworkId.value, locale: cardLocale.value, label: cardLabel })
    : null
  return data && { key: renderCacheKey(props.detail!.card.id, data), data }
})

const { drawing, state, retry } = usePrintingDrawing(request)

const select = useTemplateRef('select')

function onRetry() {
  // The button goes away while it draws, so the focus moves to the select.
  select.value?.triggerRef?.focus()
  retry()
}
</script>

<template>
  <div class="space-y-4">
    <CardFloatingImage
      :src="drawing?.url ?? scan"
      :alt="drawing ? t('card.printing.alt', { name: alt, setCode: drawing.setCode }) : alt"
      :frame="frame"
      :pendulum="pendulum"
      :aria-busy="state === 'drawing'"
      class="mx-auto w-44 sm:w-52 md:w-full"
    />

    <UFormField
      v-if="printings.length > 0"
      :label="variant === 'inventory' ? t('card.printing.showOwned') : t('card.printing.show')"
      size="sm"
      class="mx-auto max-w-64"
    >
      <USelectMenu
        ref="select"
        v-model="selection"
        :items="items"
        value-key="value"
        :filter-fields="['label', 'description']"
        :search-input="{ placeholder: t('inventory.printing.search') }"
        class="w-full max-lg:min-h-11"
        data-testid="card-printing"
      />
    </UFormField>

    <UFormField
      v-if="variant === 'catalog' && images.length > 1"
      :label="t('card.artwork.show')"
      size="sm"
      class="mx-auto max-w-64"
    >
      <CardArtworkPicker
        v-model="viewedArtwork"
        :artworks="images"
        :label="t('card.artwork.show')"
      />
    </UFormField>

    <div
      v-if="printings.length > 0"
      class="mx-auto max-w-64 space-y-2"
    >
      <!-- Keeps its line, so what is below doesn't jump while it draws. -->
      <p
        role="status"
        class="min-h-4 text-xs text-muted"
      >
        <template v-if="state === 'drawing'">
          {{ t('card.printing.drawing') }}
        </template>
        <template v-else-if="state === 'failed'">
          {{ t('card.printing.failed') }}
        </template>
      </p>
      <UButton
        v-if="state === 'failed'"
        icon="i-lucide-refresh-cw"
        color="neutral"
        variant="outline"
        size="sm"
        class="tap-target"
        :label="t('common.retry')"
        @click="onRetry"
      />
    </div>
  </div>
</template>
