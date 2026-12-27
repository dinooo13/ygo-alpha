<script setup lang="ts">
/**
 * The image of the card detail overlay and the choice of a printing below it
 * (ADR 0038). The chosen printing is drawn in the card language.
 *
 * - The catalog offers all printings and the user's own, the inventory only
 *   the owned ones, the deck editor none.
 * - It starts with the printing the overlay was opened from (an inventory row,
 *   a quick entry line), else with the owned one with the most copies, else
 *   with the standard image.
 * - Without a printing to choose, and for a card we can't draw, only the
 *   standard image shows, and also when a drawing fails. Until a drawing is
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

interface PrintingItem {
  value: string
  label: string
  description?: string
  avatar: { src?: string, icon?: string, alt: string }
  setCode?: string
}

const STANDARD = '__standard__'

const itemValue = (setCode: string, rarity: string | null) => `${setCode}|${rarity}`

// The printing to start with first: the one the overlay was opened from, then
// the detail's, sorted by copies, then those added since.
const preferred = computed(() => [
  ...props.ownedPrintings.filter(printing => printing.focused),
  ...props.detail?.ownedPrintings ?? [],
  ...props.ownedPrintings,
])

const printings = computed<PrintingItem[]>(() => {
  const { detail, variant } = props
  if (!detail || variant === 'deck' || !canDrawPrintingCard(detail)) {
    return []
  }
  const avatar = { src: `/api/catalog/artwork/${detail.images[0]!.id}`, alt: '' }
  const own = (variant === 'inventory' ? props.ownedPrintings : preferred.value).map(({ setCode, rarity }) => ({
    setCode,
    rarityKey: rarity,
    rarity: null,
    setName: detail.printings.find(printing => printing.setCode === setCode)?.setName,
  }))
  // The user's own may have a rarity, or even a set code, that the catalog
  // doesn't list.
  const list = variant === 'inventory' ? own : [...detail.printings, ...own]
  const byValue = new Map<string, PrintingItem>()
  for (const { setCode, rarityKey = null, rarity, setName } of list) {
    const value = itemValue(setCode, rarityKey ?? rarity)
    if (!byValue.has(value)) {
      byValue.set(value, {
        value,
        label: printingLabel({ setCode, rarity: rarityKey }) ?? setCode,
        description: [rarityByKey(rarityKey)?.name ?? rarity, setName].filter(Boolean).join(' · '),
        avatar,
        setCode,
      })
    }
  }
  return [...byValue.values()]
})

const items = computed<PrintingItem[]>(() => [
  { value: STANDARD, label: t('card.printing.standard'), avatar: { icon: 'i-lucide-image', alt: '' } },
  ...printings.value,
])

function preselected(): string {
  const values = new Set(printings.value.map(item => item.value))
  return preferred.value.map(({ setCode, rarity }) => itemValue(setCode, rarity)).find(value => values.has(value)) ?? STANDARD
}

// The preselection counts once per card, when its printings are there. Later
// edits of the inventory rows keep the selection, unless its printing is gone.
const selection = ref(STANDARD)
watch([() => props.detail, printings], ([detail], [oldDetail, oldPrintings]) => {
  if (detail !== oldDetail || !oldPrintings?.length || !items.value.some(item => item.value === selection.value)) {
    selection.value = preselected()
  }
}, { immediate: true })

// A message in the card language, which may differ from the interface's.
function cardLabel(key: string): string | null {
  const locale = cardLocale.value
  return te(key, locale) ? t(key, {}, { locale }) : null
}

const request = computed(() => {
  const setCode = printings.value.find(item => item.value === selection.value)?.setCode
  const data = props.detail && setCode
    ? toPrintingCardData(props.detail, { setCode, locale: cardLocale.value, label: cardLabel })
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
      :src="drawing?.url ?? src"
      :alt="drawing ? t('card.printing.alt', { name: alt, setCode: drawing.setCode }) : alt"
      :frame="frame"
      :pendulum="pendulum"
      :aria-busy="state === 'drawing'"
      class="mx-auto w-44 sm:w-52 md:w-full"
    />

    <div
      v-if="printings.length > 0"
      class="mx-auto max-w-64 space-y-2"
    >
      <UFormField
        :label="variant === 'inventory' ? t('card.printing.showOwned') : t('card.printing.show')"
        size="sm"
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
