<script setup lang="ts">
/**
 * The image of the card detail overlay and the choice of a printing and an
 * artwork below it (ADR 0038, ADR 0041). The chosen printing is drawn in the
 * card language, with the chosen artwork. In German, so is the standard image,
 * which has no set code; in English, that one is the scan.
 *
 * - The catalog offers all printings and the user's own, and a card's artworks
 *   if there are several. The inventory offers only what the user owns: each
 *   printing with the artwork picked for it. The deck editor offers nothing.
 * - It starts with the copies the overlay was opened from (an inventory row, a
 *   quick entry line), else with the owned ones with the most copies, else with
 *   the standard image.
 * - Until a drawing is ready, the previous one stays. Before the first one, and
 *   when a drawing fails, the artwork's German list image shows (ADR 0042) if
 *   there is one, else the scan. The scan is also the image of a card without
 *   German data and of one we can't draw.
 * - A drawing has the look of the printing's rarity (ADR 0045), a little after
 *   it shows. The standard image has none.
 * - A printing with extended art is drawn with it (ADR 0046). Where one set code
 *   and rarity exists with both artworks, a switch chooses; that isn't saved.
 */
import type { CardFrame } from '~~/shared/card-frame'
import { printingLabel } from '~~/shared/printing'
import { rarityByKey } from '~~/shared/rarity'
import type { CardDetailVariant, CatalogCardDetail, OwnedPrinting } from '~/utils/card-detail'
import { rarityEffect } from '~/utils/card-effect/rarity-effect'
import { canDrawPrintingCard, renderCacheKey, toPrintingCardData } from '~/utils/printing-card/data'
import { extendedArtOf } from '~/utils/printing-card/extended-art'

const props = defineProps<{
  /** What the overlay was opened with, until the detail is there: the scan and the German list image. */
  src: string | null
  srcDe?: string | null
  /** The artwork it was opened with (inventory); null or left out = the standard one. */
  artworkId?: number | null
  /** The card's name. */
  alt: string
  frame?: CardFrame
  pendulum?: boolean
  detail: CatalogCardDetail | null
  variant: CardDetailVariant
  /** What the caller knows of the printings; `inventory` offers these. Null while they load. */
  ownedPrintings: OwnedPrinting[] | null
}>()

const { t, te } = useI18n()
const { cardLocale } = useCardLocale()

type Owned = Omit<OwnedPrinting, 'focused'>

interface PrintingItem {
  value: string
  label: string
  description?: string
  setCode?: string
  rarityKey?: string | null
  /** Inventory only: the artwork of these copies. */
  artworkId: number | null
}

const STANDARD = '__standard__'

const images = computed(() => props.detail?.images ?? [])
const callerPrintings = computed(() => props.ownedPrintings ?? [])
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
const known = computed(() => callerPrintings.value.filter(owned => owned.setCode !== null || pickedArtwork(owned) !== null))
const focused = computed(() => {
  const toldApart = known.value.some(owned => pickedArtwork(owned) !== null)
  return (toldApart ? callerPrintings.value : known.value).filter(owned => owned.focused)
})
const preferred = computed<Owned[]>(() => [...focused.value, ...props.detail?.ownedPrintings ?? [], ...known.value])

const printings = computed<PrintingItem[]>(() => {
  const { detail, variant } = props
  if (!detail || variant === 'deck' || (variant === 'catalog' && !drawable.value)) {
    return []
  }
  const own = (variant === 'inventory' ? callerPrintings.value : preferred.value).map(owned => ({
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
          rarityKey,
          artworkId,
        })
  }
  return [...byValue.values()]
})

// The preselection counts once per card, when its printings are there. When an
// inventory row on show is edited, the selection goes with it to its new
// printing or artwork; other edits keep it, unless its option is gone.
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

// The option of each inventory row, by the row's id.
const rowValues = computed(() => new Map(callerPrintings.value.flatMap(owned =>
  (owned.rowIds ?? []).map(id => [id, itemValue(owned)] as const))))

watch([() => props.detail, printings, rowValues], ([detail, list, rows], [oldDetail, oldList, oldRows]) => {
  const values = new Set([STANDARD, ...list.map(item => item.value)])
  const edited = detail === oldDetail
    ? [...rows].find(([id, value]) => oldRows?.get(id) === selection.value && value !== selection.value)
    : undefined
  if (edited) {
    selection.value = edited[1]
  }
  else if (detail !== oldDetail || !oldList?.length || !values.has(selection.value)) {
    const first = props.variant === 'deck' ? undefined : preferred.value.find(owned => values.has(itemValue(owned)))
    selection.value = first ? itemValue(first) : STANDARD
    if (detail !== oldDetail) {
      viewedArtwork.value = first ? firstArtwork(first) : null
    }
  }
}, { immediate: true })

const selected = computed(() => printings.value.find(item => item.value === selection.value))
// Without inventory rows, the artwork the overlay was opened with.
const shownArtwork = computed(() => {
  if (props.variant !== 'inventory') {
    return viewedArtwork.value
  }
  return (callerPrintings.value.length > 0 ? selected.value?.artworkId : props.artworkId) ?? null
})

const items = computed(() => [
  { value: STANDARD, label: t('card.printing.standard'), avatar: { icon: 'i-lucide-image', alt: '' } },
  ...printings.value.map(item => ({
    ...item,
    avatar: { src: artworkUrl((props.variant === 'inventory' ? item.artworkId : viewedArtwork.value) ?? images.value[0]!.id), alt: '' },
  })),
])

// What shows without a drawing: the artwork's German list image, else its scan.
const image = computed(() => images.value.find(({ id }) => id === shownArtwork.value) ?? images.value[0])
const listImage = computed(() => cardLocale.value === 'de' ? (image.value ? image.value.imageDe : props.srcDe) ?? null : null)
const brokenListImage = ref<string | null>(null)
const undrawn = computed(() => listImage.value !== null && listImage.value !== brokenListImage.value
  ? listImage.value
  : image.value?.imageUrl ?? props.src)

// Extended art (ADR 0046). The switch counts for the printing it was used on.
const extendedArt = computed(() => extendedArtOf(selected.value?.setCode, selected.value?.rarityKey))
const chosenExtended = ref(false)
watch(selection, () => {
  chosenExtended.value = false
})
const showsExtended = computed(() => extendedArt.value === 'always' || (extendedArt.value === 'choice' && chosenExtended.value))

// A message in the card language, which may differ from the interface's.
function cardLabel(key: string): string | null {
  const locale = cardLocale.value
  return te(key, locale) ? t(key, {}, { locale }) : null
}

const request = computed(() => {
  const { detail, ownedPrintings } = props
  // While the inventory rows load, nothing says yet which printing to draw.
  if (!detail || ownedPrintings === null) {
    return null
  }
  // The German standard image has no set code (''); the English one is the scan.
  const setCode = selected.value?.setCode ?? (cardLocale.value === 'de' && detail.card.nameDe ? '' : null)
  const data = setCode === null
    ? null
    : toPrintingCardData(detail, {
        setCode,
        artworkId: shownArtwork.value,
        extendedRarity: showsExtended.value ? selected.value?.rarityKey : null,
        locale: cardLocale.value,
        label: cardLabel,
      })
  return data && { key: renderCacheKey(detail.card.id, data), data, effect: rarityEffect(selected.value?.rarityKey) }
})

const { drawing, state, retry } = usePrintingDrawing(request)

function onImageError() {
  if (!drawing.value) {
    brokenListImage.value = listImage.value
  }
}

const status = computed(() => {
  if (state.value !== 'drawing' && state.value !== 'failed') {
    return ''
  }
  if (selected.value?.setCode) {
    return state.value === 'drawing' ? t('card.printing.drawing') : t('card.printing.failed')
  }
  return state.value === 'drawing' ? t('card.printing.drawingCard') : t('card.printing.failedCard')
})

const select = useTemplateRef('select')
const statusLine = useTemplateRef('statusLine')

function onRetry() {
  // The button goes away while it draws, so the focus moves to the select, or
  // without one to the message.
  (select.value?.triggerRef ?? statusLine.value)?.focus()
  retry()
}
</script>

<template>
  <div class="space-y-4">
    <CardFloatingImage
      :src="drawing?.url ?? undrawn"
      :alt="drawing?.setCode ? t('card.printing.alt', { name: alt, setCode: drawing.setCode }) : alt"
      :frame="frame"
      :pendulum="pendulum"
      :effect="drawing?.effect"
      :aria-busy="state === 'drawing'"
      class="mx-auto w-44 sm:w-52 md:w-full"
      @error="onImageError"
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

    <div
      v-if="extendedArt"
      class="mx-auto max-w-64 space-y-1"
    >
      <USwitch
        v-if="extendedArt === 'choice'"
        v-model="chosenExtended"
        :label="t('card.printing.extended')"
        size="sm"
        :ui="{ root: 'items-center max-lg:min-h-11', base: 'tap-area', label: 'tap-area' }"
      />
      <p
        v-if="showsExtended && state !== 'failed'"
        class="text-xs text-muted"
      >
        {{ t('card.printing.extendedHint') }}
      </p>
    </div>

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
      v-if="printings.length > 0 || request"
      class="mx-auto max-w-64 space-y-2"
    >
      <!-- Keeps its line, so what is below doesn't jump while it draws. -->
      <p
        ref="statusLine"
        role="status"
        tabindex="-1"
        class="min-h-4 text-xs text-muted focus:outline-none"
      >
        {{ status }}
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
