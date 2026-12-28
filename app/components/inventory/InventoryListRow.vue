<script setup lang="ts">
/**
 * One "Liste" row of the inventory (#135): for reading, not editing. Name,
 * type, attribute, the printing when it is known (ADR 0034), the start of
 * the card text in the card language (ADR 0015), the note, the quantity, the
 * price of one copy (ADR 0043) and the collection. The whole row
 * opens the card's detail panel, where the copies are edited.
 *
 * The card name is the row's button; `stretched-link` makes the whole row
 * clickable (square, and its focus ring inset: the list clips anything
 * outside a row). The retired badge is a click/tap popover that raises
 * itself above it (`CardRetiredBadge`), so a tap opens its hint instead of
 * the card; it is focusable and must never be inside the button. So are the
 * Cardmarket link (#185) and the "Verschieben" button (icon only, with
 * tooltips, #197) and, while the page is selecting, the checkbox. A row
 * without a collection shows none: the "Ohne Sammlung" filter covers that.
 */
import type { CardPrice } from '~~/shared/card-price'
import { CARD_TEXT_EXCERPT_LENGTH } from '~~/shared/inventory'
import { cardFrame } from '~~/shared/card-frame'
import { printingLabel as stackPrintingLabel } from '~~/shared/printing'

interface InventoryListItem {
  id: string
  collectionId: string | null
  quantity: number
  note?: string | null
  cardName: string
  /** Official German name (ADR 0015); null when there is none. */
  cardNameDe?: string | null
  cardType: string
  cardAttribute?: string | null
  /** The first `CARD_TEXT_EXCERPT_LENGTH` characters of the card text, English and German. */
  cardTextExcerpt?: string | null
  cardTextExcerptDe?: string | null
  /** YGOPRODeck no longer lists the card (ADR 0019). */
  cardRetired?: boolean
  imageUrlSmall: string | null
  /** Our drawn German image of the same artwork (ADR 0042). */
  imageDe?: string | null
  /** The stack's set code and rarity key (ADR 0034); `null` = unknown. */
  setCode?: string | null
  rarity?: string | null
  /** The name of the set the set code belongs to. */
  setName?: string | null
  /** The picked artwork's number (ADR 0041), which `imageUrlSmall` shows; `null` = the standard one. */
  artworkNumber?: number | null
  /** What one copy costs on Cardmarket (ADR 0043); null = no price. */
  price?: CardPrice | null
}

const props = defineProps<{
  item: InventoryListItem
  /** The row's collection, already resolved to a label. */
  collectionLabel: string
  /** False when the page is already scoped to one collection (or to none). */
  showCollection: boolean
  /** The page is selecting rows: a checkbox shows in front of the row. */
  selectable?: boolean
  selected?: boolean
}>()

const emit = defineEmits<{
  open: []
  move: []
  toggle: []
}>()

const { t, n } = useI18n()
const { cardName, cardDesc } = useCardText()
const { priceText } = useCardPrice()
const frame = computed(() => cardFrame({ type: props.item.cardType }))
const displayName = computed(() => cardName({ name: props.item.cardName, nameDe: props.item.cardNameDe }))
const metaId = useId()
const printingLabel = computed(() => stackPrintingLabel({ setCode: props.item.setCode ?? null, rarity: props.item.rarity ?? null }))

// One flowing line of text: the card's line breaks (some stored as "\r\n",
// which the HTML parser would turn into "\n" and so break hydration) become
// spaces. "…" when the server cut the text.
const excerpt = computed(() => {
  const raw = cardDesc({ desc: props.item.cardTextExcerpt ?? null, descDe: props.item.cardTextExcerptDe })
  const text = raw?.replace(/\s+/g, ' ').trim()
  if (!raw || !text) {
    return null
  }
  return raw.length >= CARD_TEXT_EXCERPT_LENGTH ? `${text}…` : text
})
</script>

<template>
  <!-- One markup for every width: stacked on phones; from `sm` up the
       quantity and collection sit on the name's line, next to the actions. -->
  <li class="group relative flex gap-3 px-4 py-3 transition-colors hover:bg-elevated/40 focus-within:bg-elevated/40">
    <UCheckbox
      v-if="selectable"
      :model-value="selected"
      class="relative z-10 self-center"
      :aria-label="t('inventory.select.row', { name: displayName })"
      @update:model-value="emit('toggle')"
    />

    <CardThumb
      :src="item.imageUrlSmall"
      :src-de="item.imageDe"
      :alt="displayName"
      size="lg"
      class="sm:w-12"
      :frame="frame?.frame"
      :pendulum="frame?.pendulum"
    />

    <div class="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:gap-4">
      <div class="min-w-0 flex-1 space-y-1.5">
        <p class="text-sm font-medium text-highlighted">
          <button
            type="button"
            aria-haspopup="dialog"
            :aria-describedby="metaId"
            class="stretched-link line-clamp-2 text-left transition-colors group-hover:text-primary after:rounded-none focus-visible:after:-outline-offset-2"
            @click="emit('open')"
          >
            {{ displayName }}
          </button>
          <span
            v-if="item.artworkNumber"
            class="sr-only"
          > {{ t('card.artwork.number', { number: n(item.artworkNumber, 'integer') }) }}</span>
        </p>
        <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <CardTypeChip
            :type="item.cardType"
            size="xs"
          />
          <CardAttributeOrb
            v-if="item.cardAttribute"
            :attribute="item.cardAttribute"
            size="xs"
          />
          <span
            v-if="printingLabel"
            class="inline-flex min-w-0 items-center gap-1 text-[0.6875rem] text-muted"
            :title="item.setName ?? undefined"
            data-testid="row-printing"
          >
            <UIcon
              name="i-lucide-layers"
              class="size-3.5 shrink-0"
              aria-hidden="true"
            />
            <span class="sr-only">{{ t('card.field.printing') }}: </span>
            <span class="truncate font-mono">{{ printingLabel }}</span>
          </span>
        </div>
        <p
          v-if="excerpt"
          class="line-clamp-2 text-xs leading-5 text-toned"
          data-testid="card-text-excerpt"
        >
          <span class="sr-only">{{ t('card.detail.cardText') }}: </span>{{ excerpt }}
        </p>
        <p
          v-if="item.note"
          class="line-clamp-1 text-xs text-muted"
          :title="item.note"
        >
          <span class="sr-only">{{ t('card.field.note') }}: </span>{{ item.note }}
        </p>
        <div
          v-if="item.cardRetired"
          class="w-fit"
        >
          <CardRetiredBadge />
        </div>
      </div>

      <!-- Facts on the name's line: the quantity, and under it from `sm` up
           (next to it on phones) the price of one copy when it is known, and
           the collection when the row has one and the page isn't scoped to
           one already. -->
      <div
        :id="metaId"
        class="flex min-w-0 shrink-0 items-baseline gap-2 sm:max-w-40 sm:flex-col sm:items-end sm:gap-1"
      >
        <span class="font-numeric text-sm font-semibold tracking-[0.04em] text-highlighted tabular-nums">
          <span class="sr-only">{{ t('card.field.quantity') }}: </span>×{{ n(item.quantity, 'integer') }}
        </span>
        <span
          v-if="item.price"
          class="font-numeric whitespace-nowrap text-xs text-toned tabular-nums"
          :title="t('inventory.price.perCard')"
          data-testid="row-price"
        >
          <span class="sr-only">{{ t('inventory.price.perCard') }}: </span>{{ priceText(item.price) }}
        </span>
        <span
          v-if="showCollection && item.collectionId"
          class="inline-flex min-w-0 max-w-full items-center gap-1 text-xs text-muted"
        >
          <UIcon
            name="i-lucide-folder"
            class="size-3.5 shrink-0"
            aria-hidden="true"
          />
          <span class="sr-only">{{ t('card.field.collection') }}: </span>
          <span class="truncate">{{ collectionLabel }}</span>
        </span>
      </div>
    </div>

    <!-- Two icon-only ghost buttons of one size (28px, 44px below `lg`),
         centred on the name's first line (20px) by the negative margins;
         stacked on phones. -->
    <div class="-me-3 -mt-3 flex shrink-0 flex-col items-center self-start sm:flex-row lg:-me-1.5 lg:-mt-1">
      <CardMarketLink
        :name="item.cardName"
        :display-name="displayName"
        size="sm"
      />
      <UTooltip :text="t('inventory.move.submit')">
        <UButton
          icon="i-lucide-folder-input"
          color="neutral"
          variant="ghost"
          size="sm"
          class="tap-target relative z-10"
          :aria-label="t('inventory.move.rowAction', { name: displayName })"
          @click="emit('move')"
        />
      </UTooltip>
    </div>
  </li>
</template>
