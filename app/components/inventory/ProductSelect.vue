<script setup lang="ts">
/**
 * The price of one copy where several Cardmarket products fit, as a button that
 * opens those products (ADR 0044): picking one gives the copies its exact
 * price, "Nicht festgelegt" takes that back. Of several copies, the pick can be
 * for some only: two copies of one printing can be different products.
 *
 * Cardmarket's files don't say what sets the products apart, so an option shows
 * only what they do say, and links to the product's page. Buttons, not radios,
 * for the same reason as in `CardArtworkPicker`: every pick is saved.
 */
import { cardmarketProductUrl, PRODUCT_DAY_UNKNOWN } from '~~/shared/card-price'
import type { CardPrice, CardProduct } from '~~/shared/card-price'
import { DEFAULT_APP_LOCALE, isAppLocale } from '~~/shared/locale'
import { formatIsoDate } from '~/utils/rule-description'

const props = defineProps<{
  /** The products that fit, the cheapest first. */
  products: CardProduct[]
  /** The stack's label, for the accessible name. */
  label: string
  /** The picked product; it can be missing in `products`. */
  modelValue: number | null
  price: CardPrice | null
  /** The stack's copies. */
  quantity: number
}>()

const emit = defineEmits<{ pick: [productId: number | null, copies: number] }>()

const { t, d, locale } = useI18n()
const count = useCount()
const { priceText } = useCardPrice()

const open = ref(false)
const copies = ref(1)
watch(open, () => {
  copies.value = props.quantity
})

const picked = computed(() => props.products.find(({ id }) => id === props.modelValue))
const shownPrice = computed(() => props.price ? priceText(props.price) : t('inventory.price.product.noPrice'))
const lowest = computed(() => props.products[0]?.cents ?? null)

/** Why the picked product's price isn't the shown one. */
const pickNote = computed(() => {
  if (props.modelValue === null || typeof picked.value?.cents === 'number') {
    return null
  }
  return t(`inventory.price.product.${picked.value ? 'unpriced' : 'gone'}`, { id: props.modelValue })
})

// The day only helps where it differs.
const daysDiffer = computed(() => new Set(props.products.map(({ addedOn }) => addedOn)).size > 1)

function dayText(addedOn: string | null): string | null {
  if (!addedOn || !daysDiffer.value) {
    return null
  }
  return addedOn === PRODUCT_DAY_UNKNOWN
    ? t('inventory.price.product.addedEarly')
    : t('inventory.price.product.added', { date: formatIsoDate({ t, d }, addedOn) })
}

const options = computed(() => props.products.map(({ id, cents, addedOn, anniversary }) => {
  const number = t('inventory.price.product.number', { id })
  return {
    id,
    price: cents === null ? t('inventory.price.product.noPrice') : priceText({ cents, from: false }),
    details: [anniversary ? t('inventory.price.product.anniversary') : null, dayText(addedOn), number].filter(Boolean).join(' · '),
    number,
    href: cardmarketProductUrl(id, isAppLocale(locale.value) ? locale.value : DEFAULT_APP_LOCALE),
  }
}))

function pick(id: number | null) {
  open.value = false
  if (id !== props.modelValue) {
    emit('pick', id, copies.value)
  }
}

const OPTION = 'flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-start hover:bg-elevated focus-visible:outline-2 focus-visible:outline-focus aria-pressed:bg-elevated'
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'start' }"
  >
    <button
      type="button"
      data-product-select
      class="tap-area inline-flex cursor-pointer items-center gap-1 rounded-sm font-numeric text-sm font-semibold text-highlighted tabular-nums hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      :aria-label="`${t('inventory.price.product.pick', { label })}, ${shownPrice}`"
    >
      {{ shownPrice }}
      <UIcon
        name="i-lucide-chevron-down"
        class="size-3.5 text-muted"
        aria-hidden="true"
      />
    </button>
    <template #content>
      <div
        class="max-h-(--reka-popper-available-height) w-80 max-w-[calc(100vw-2rem)] space-y-2 overflow-y-auto p-3"
        data-testid="product-picker"
      >
        <p class="text-sm font-semibold text-highlighted">
          {{ t('inventory.price.product.title') }}
        </p>
        <p
          v-if="products.length > 1"
          class="text-xs text-muted"
        >
          {{ t('inventory.price.product.hint') }}
        </p>
        <p
          v-if="pickNote"
          class="text-xs text-toned"
          data-testid="product-note"
        >
          {{ pickNote }}
        </p>
        <div
          v-if="quantity > 1"
          class="flex flex-wrap items-center gap-2 text-xs text-toned"
        >
          {{ t('inventory.price.product.copies') }}
          <CardQuantityStepper
            v-model="copies"
            :min="1"
            :max="quantity"
            :input-label="t('inventory.price.product.copiesInput')"
            :decrease-label="t('inventory.price.product.copiesLess')"
            :increase-label="t('inventory.price.product.copiesMore')"
          />
          {{ count('inventory.price.product.copiesOf', quantity) }}
        </div>
        <ul
          class="space-y-1"
          :aria-label="t('inventory.price.product.title')"
        >
          <li class="flex">
            <button
              type="button"
              :class="OPTION"
              :aria-pressed="modelValue === null"
              @click="pick(null)"
            >
              <UIcon
                name="i-lucide-check"
                class="size-4 shrink-0 text-primary"
                :class="{ invisible: modelValue !== null }"
                aria-hidden="true"
              />
              <span class="min-w-0">
                <span class="block text-sm text-highlighted">{{ t('inventory.price.product.none') }}</span>
                <span
                  v-if="lowest !== null"
                  class="block text-xs text-muted"
                >{{ priceText({ cents: lowest, from: products.length > 1 }) }}</span>
              </span>
            </button>
          </li>
          <li
            v-for="option in options"
            :key="option.id"
            class="flex items-center gap-1"
          >
            <button
              type="button"
              :class="OPTION"
              :aria-pressed="option.id === modelValue"
              @click="pick(option.id)"
            >
              <UIcon
                name="i-lucide-check"
                class="size-4 shrink-0 text-primary"
                :class="{ invisible: option.id !== modelValue }"
                aria-hidden="true"
              />
              <span class="min-w-0">
                <span class="block font-numeric text-sm font-semibold text-highlighted tabular-nums">{{ option.price }}</span>
                <span class="block text-xs text-muted">{{ option.details }}</span>
              </span>
            </button>
            <UButton
              :to="option.href"
              external
              target="_blank"
              rel="noopener noreferrer"
              icon="i-lucide-external-link"
              color="neutral"
              variant="ghost"
              size="sm"
              class="tap-target shrink-0"
              :aria-label="t('inventory.price.product.open', { product: option.number })"
            />
          </li>
        </ul>
      </div>
    </template>
  </UPopover>
</template>
