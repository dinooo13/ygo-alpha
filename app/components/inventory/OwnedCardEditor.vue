<script setup lang="ts">
/**
 * "Im Inventar": the user's copies of one card, one row per collection,
 * printing, artwork and picked Cardmarket product (ADR 0017, ADR 0034, ADR
 * 0041, ADR 0044), edited in place. The inventory's section of the card detail
 * overlay (`CardDetailModal`, #88/#135), the same from "Galerie" and "Liste".
 *
 * - Per row: the collection (a select; picking one that already holds the
 *   card in the same printing merges the copies into it), the quantity
 *   (− / input / +; 0 asks to remove the row), a remove button, the printing
 *   (set code and rarity, each optional; picking a printing the collection
 *   already holds merges too), the artwork of a card with several (the same
 *   way), the price of one copy (ADR 0043), which opens the products to pick
 *   from where several fit (ADR 0044), and the note (explicit save).
 * - "Zu Sammlung hinzufügen" adds one copy to a collection the card isn't in
 *   yet; it stays when the last row is gone, so the card can come back.
 * - The rows come from `GET /api/inventory?catalogCardId=`. They are sorted
 *   here (no collection first, then by name, printing, artwork and product) so
 *   they don't jump around after an edit; the API orders by `updatedAt`.
 * - Every change is saved at once and optimistically. All writes run one
 *   after another through one queue, so a quick "+ + +" sends 2, 3, 4 in
 *   order and the last value wins. A failed write shows the translated error
 *   and reloads the rows. Controls stay enabled while a write is in flight:
 *   disabling a focused button would drop keyboard focus to the page.
 *   `LayoutSaveStatus` in the heading shows "Speichert…", then "Gespeichert"
 *   for a moment (#197).
 */
import type { CardPrice, CardProduct } from '~~/shared/card-price'
import { printingLabel } from '~~/shared/printing'
import type { StackPrinting } from '~~/shared/printing'
import type { OwnedPrinting } from '~/utils/card-detail'

interface OwnedRow {
  id: string
  collectionId: string | null
  /** Set code and rarity key, `null` = unknown (ADR 0034). */
  setCode: string | null
  rarity: string | null
  /** The picked artwork, `null` = the standard one (ADR 0041). */
  artworkId: number | null
  /** It has a pick the catalog dropped: shows the standard one, but isn't the same entry. */
  artworkDropped: boolean
  quantity: number
  note: string | null
  /** What one copy costs (ADR 0043); null = no price. */
  price: CardPrice | null
  /** The picked Cardmarket product, `null` = not picked (ADR 0044). */
  productId: number | null
  /** The products to pick from; empty when there is nothing to choose. */
  products: CardProduct[]
}

interface OwnedRowResponse {
  id: string
  collectionId: string | null
  setCode?: string | null
  rarity?: string | null
  artworkId?: number | null
  artworkDropped?: boolean
  quantity: number
  note: string | null
  price?: CardPrice | null
  productId?: number | null
  products?: CardProduct[]
}

interface CollectionOption {
  id: string
  name: string
}

const props = defineProps<{
  catalogCardId: number
  /** The card's display name, for the removal question. */
  cardLabel: string
  collections: CollectionOption[]
  /** The row the overlay was opened from ("Liste"): highlighted and scrolled into view. */
  focusRowId?: string | null
  /**
   * Called with the card's id after every successful write, so the page behind
   * the overlay can refresh. A function prop rather than an emit on purpose: a
   * queued write can finish after the overlay has closed, and Vue drops the
   * emits of an unmounted component.
   */
  afterWrite?: (catalogCardId: number) => void
}>()

/** The printings and artworks of the rows, for the overlay's image; null until they are loaded. */
const emit = defineEmits<{ printings: [printings: OwnedPrinting[] | null] }>()

const NONE = '__no_collection__'

const { t, n } = useI18n()
const apiError = useApiError()
const { confirm } = useConfirm()
const toast = useToast()

const { priceText } = useCardPrice()

const rows = ref<OwnedRow[]>([])
const priceDate = ref<string | null>(null)
const loadState = ref<'loading' | 'ready' | 'error'>('loading')
/** The first load of this card is over. A retry keeps what the overlay shows. */
const rowsLoaded = ref(false)
const errorMessage = ref('')
const liveMessage = ref('')
const editingNoteId = ref<string | null>(null)
const noteDraft = ref('')

const root = useTemplateRef<HTMLElement>('root')
const heading = useTemplateRef<HTMLElement>('heading')

const total = computed(() => rows.value.reduce((sum, row) => sum + row.quantity, 0))

// Each printing and artwork once, whatever collections it is in.
const ownedPrintings = computed(() => {
  if (!rowsLoaded.value) {
    return null
  }
  const printings = new Map<string, OwnedPrinting>()
  for (const { id, setCode, rarity, artworkId } of rows.value) {
    const key = `${setCode}|${rarity}|${artworkId}`
    const same = printings.get(key)
    const focused = id === props.focusRowId || same?.focused === true
    printings.set(key, { setCode, rarity, artworkId, rowIds: [...same?.rowIds ?? [], id], focused })
  }
  return [...printings.values()]
})
watch(ownedPrintings, printings => emit('printings', printings), { immediate: true })

function collectionName(collectionId: string | null): string {
  if (collectionId === null) {
    return t('inventory.noCollection')
  }
  return props.collections.find(c => c.id === collectionId)?.name ?? t('inventory.breakdown.unnamedCollection')
}

const { setCodes, artworks, loading: printingsLoading } = useCardPrintings(() => props.catalogCardId)
const { pickedArtworkName } = useArtworkName(artworks)

// The printing, the picked artwork and the picked product's price, or null when none is known.
function copiesLabel(row: OwnedRow, withProduct = true): string | null {
  const productPrice = withProduct && row.productId !== null && row.price ? priceText(row.price) : null
  return [printingLabel(row), pickedArtworkName(row.artworkId), productPrice].filter(Boolean).join(' · ') || null
}

// The row in the controls' labels: its collection and, when known, its
// printing, artwork and product, so two of them in one collection stay apart.
function collectionLabel(row: OwnedRow, withProduct = true): string {
  return [collectionName(row.collectionId), copiesLabel(row, withProduct)].filter(Boolean).join(' · ')
}

function toOwnedRow(item: OwnedRowResponse): OwnedRow {
  return {
    id: item.id,
    collectionId: item.collectionId,
    setCode: item.setCode ?? null,
    rarity: item.rarity ?? null,
    artworkId: item.artworkId ?? null,
    artworkDropped: item.artworkDropped ?? false,
    quantity: item.quantity,
    note: item.note,
    price: item.price ?? null,
    productId: item.productId ?? null,
    products: item.products ?? [],
  }
}

const collectionItems = computed(() => [
  { label: t('inventory.noCollection'), value: NONE },
  ...props.collections.map(c => ({ label: c.name, value: c.id })),
])

// The collections the card isn't in yet ("Ohne Sammlung" first).
const addItems = computed(() => {
  const used = new Set(rows.value.map(row => row.collectionId))
  const targets: Array<string | null> = [
    ...(used.has(null) ? [] : [null]),
    ...props.collections.filter(c => !used.has(c.id)).map(c => c.id),
  ]
  return targets.map(collectionId => ({
    label: collectionName(collectionId),
    onSelect: () => addTo(collectionId),
  }))
})

function compareCollections(a: string | null, b: string | null): number {
  if (a === b) {
    return 0
  }
  if (a === null || b === null) {
    return a === null ? -1 : 1
  }
  return collectionName(a).localeCompare(collectionName(b)) || a.localeCompare(b)
}

function sortRows(list: OwnedRow[]): OwnedRow[] {
  // No collection first, then by collection name; within a collection
  // "printing unknown" first, then by printing, artwork (standard first) and
  // product (not picked first).
  return [...list].sort((a, b) =>
    compareCollections(a.collectionId, b.collectionId)
    || (printingLabel(a) ?? '').localeCompare(printingLabel(b) ?? '')
    || (a.artworkId ?? 0) - (b.artworkId ?? 0)
    || (a.productId ?? 0) - (b.productId ?? 0))
}

let latest = 0

async function loadRows() {
  if (import.meta.server) {
    return
  }
  const request = ++latest
  try {
    const { items, priceDate: date } = await $fetch<{ items: OwnedRowResponse[], priceDate?: string | null }>('/api/inventory', {
      query: { catalogCardId: props.catalogCardId, pageSize: 100 },
    })
    if (request !== latest) {
      return
    }
    rows.value = sortRows(items.map(toOwnedRow))
    priceDate.value = date ?? null
    loadState.value = 'ready'
    rowsLoaded.value = true
  }
  catch {
    if (request === latest) {
      loadState.value = 'error'
      rowsLoaded.value = true
    }
  }
}

function rowElement(id: string): HTMLElement | undefined {
  return [...(root.value?.querySelectorAll<HTMLElement>('[data-row-id]') ?? [])].find(el => el.dataset.rowId === id)
}

const ROW_CONTROLS = {
  collection: '[data-collection-select]',
  printing: '[data-printing-select] button, [data-printing-select] input',
  artwork: '[data-artwork-select]',
  product: '[data-product-select]',
  note: '[data-note-button]',
}

async function focusRowControl(id: string, control: keyof typeof ROW_CONTROLS = 'collection') {
  await nextTick()
  const row = rowElement(id)
  // The artwork's select goes away with a dropped pick (`artworkDropped`), the product's with a range.
  const target = row?.querySelector<HTMLElement>(ROW_CONTROLS[control]) ?? row?.querySelector<HTMLElement>(ROW_CONTROLS.collection)
  target?.focus()
}

watch(() => props.catalogCardId, async () => {
  loadState.value = 'loading'
  rowsLoaded.value = false
  rows.value = []
  await loadRows()
  if (props.focusRowId) {
    await nextTick()
    rowElement(props.focusRowId)?.scrollIntoView?.({ block: 'nearest' })
  }
}, { immediate: true })

// One write after another (`useQueuedWrites`). `afterWrite` and the reload
// after a failure run inside the queued task, so the next write waits for
// them, as before.
const writes = useQueuedWrites()

async function enqueue(task: () => Promise<void>): Promise<boolean> {
  errorMessage.value = ''
  const result = await writes.enqueue(async () => {
    try {
      await task()
    }
    catch (error) {
      errorMessage.value = apiError(error, 'inventory.editor.saveFailed')
      await loadRows()
      return false
    }
    props.afterWrite?.(props.catalogCardId)
    return true
  })
  return result.ok && result.value
}

function setQuantity(row: OwnedRow, value: number) {
  if (value < 1) {
    requestRemove(row)
    return
  }
  const { id } = row
  row.quantity = value
  enqueue(async () => {
    await $fetch(`/api/inventory/${id}`, { method: 'PATCH', body: { quantity: value } })
    // A reload in between (after a move) may have brought an older value.
    const current = rows.value.find(r => r.id === id)
    if (current) {
      current.quantity = value
    }
    liveMessage.value = t('inventory.editor.status', { collection: collectionLabel(row), count: n(value, 'integer') }, value)
  })
}

function moveRow(row: OwnedRow, value: string) {
  const collectionId = value === NONE ? null : value
  if (collectionId === row.collectionId) {
    return
  }
  const { id } = row
  const target = collectionName(collectionId)
  row.collectionId = collectionId
  enqueue(async () => {
    const saved = await $fetch<{ id: string }>(`/api/inventory/${id}`, { method: 'PATCH', body: { collectionId } })
    if (saved.id !== id) {
      toast.add({ title: t('inventory.editor.merged', { collection: target }), color: 'success', icon: 'i-lucide-merge' })
    }
    await loadRows()
    await focusRowControl(saved.id)
  })
}

function setPrinting(row: OwnedRow, printing: StackPrinting) {
  if (printing.setCode === row.setCode && printing.rarity === row.rarity) {
    return
  }
  row.setCode = printing.setCode
  row.rarity = printing.rarity
  // The old printing's; the new one's comes with the saved row.
  row.price = null
  row.productId = null
  row.products = []
  savePart(row, { setCode: printing.setCode, rarity: printing.rarity }, 'printing')
}

function setArtwork(row: OwnedRow, artworkId: number | null) {
  if (artworkId === row.artworkId && !row.artworkDropped) {
    return
  }
  row.artworkId = artworkId
  row.artworkDropped = false
  savePart(row, { artworkId }, 'artwork')
}

function setProduct(row: OwnedRow, productId: number | null, copies: number) {
  if (copies < row.quantity) {
    splitOff(row, productId, copies)
    return
  }
  const cents = row.products.find(product => product.id === productId)?.cents ?? null
  const lowest = row.products[0]?.cents ?? null
  row.productId = productId
  row.price = cents !== null
    ? { cents, from: false }
    : lowest !== null ? { cents: lowest, from: row.products.length > 1 || productId !== null } : null
  savePart(row, { productId }, 'product')
}

// The rows some copies are just leaving, by id: a reload in between replaces
// the rows. Their quantity can't be changed until the reload after the save: a
// "+" would save a number that counts copies which are, or aren't, still
// there. The focus is on the price then, not in the stepper.
const splitting = ref<string[]>([])

async function splitOff(row: OwnedRow, productId: number | null, copies: number) {
  const { id } = row
  splitting.value.push(id)
  await savePart(row, { productId, copies }, 'product')
  splitting.value.splice(splitting.value.indexOf(id), 1)
}

// The printing, the artwork and the product are part of what a row is: the
// change can merge it into another row of its collection.
function savePart(row: OwnedRow, body: Partial<OwnedRow> & { copies?: number }, control: 'printing' | 'artwork' | 'product'): Promise<boolean> {
  const { id } = row
  const target = collectionName(row.collectionId)
  return enqueue(async () => {
    const saved = await $fetch<{ id: string }>(`/api/inventory/${id}`, { method: 'PATCH', body })
    // Some of the copies can also become a row of their own.
    if (saved.id !== id && rows.value.some(other => other.id === saved.id)) {
      toast.add({ title: t('inventory.editor.merged', { collection: target }), color: 'success', icon: 'i-lucide-merge' })
    }
    await loadRows()
    await focusRowControl(saved.id, control)
  })
}

async function requestRemove(row: OwnedRow) {
  const names = { name: props.cardLabel, collection: collectionName(row.collectionId) }
  const printing = copiesLabel(row)
  const confirmed = await confirm({
    title: t('inventory.confirm.removeRow.title'),
    // The printing and the artwork stand with the card, so only the collection's name is quoted.
    description: printing
      ? t('inventory.confirm.removeRow.descriptionPrinting', { ...names, printing })
      : t('inventory.confirm.removeRow.description', names),
  })
  if (!confirmed) {
    return
  }
  const { id } = row
  enqueue(async () => {
    await $fetch(`/api/inventory/${id}`, { method: 'DELETE' })
    rows.value = rows.value.filter(r => r.id !== id)
    await nextTick()
    heading.value?.focus()
  })
}

// Adding focuses the new row once it's there, so the menu must not hand
// focus back to its button when it closes.
let adding = false

function addTo(collectionId: string | null) {
  adding = true
  enqueue(async () => {
    try {
      const created = await $fetch<{ id: string }>('/api/inventory', {
        method: 'POST',
        body: { catalog_card_id: props.catalogCardId, collection_id: collectionId, quantity: 1 },
      })
      await loadRows()
      await focusRowControl(created.id)
    }
    catch (error) {
      await nextTick()
      root.value?.querySelector<HTMLElement>('[data-add-button]')?.focus()
      throw error
    }
    finally {
      adding = false
    }
  })
}

function onAddMenuCloseAutoFocus(event: Event) {
  if (adding) {
    event.preventDefault()
  }
}

function startNote(row: OwnedRow) {
  editingNoteId.value = row.id
  noteDraft.value = row.note ?? ''
}

function cancelNote(row: OwnedRow) {
  editingNoteId.value = null
  focusRowControl(row.id, 'note')
}

function saveNote(row: OwnedRow) {
  const { id } = row
  const note = noteDraft.value.trim() || null
  row.note = note
  editingNoteId.value = null
  focusRowControl(id, 'note')
  enqueue(async () => {
    await $fetch(`/api/inventory/${id}`, { method: 'PATCH', body: { note } })
    const current = rows.value.find(r => r.id === id)
    if (current) {
      current.note = note
    }
  })
}

function retry() {
  loadState.value = 'loading'
  loadRows()
}
</script>

<template>
  <section
    ref="root"
    class="space-y-3"
  >
    <div class="flex items-baseline justify-between gap-3">
      <h3
        ref="heading"
        tabindex="-1"
        class="text-sm font-semibold text-highlighted focus:outline-none"
      >
        {{ t('inventory.preview.owned') }}
      </h3>
      <!-- "Speichert…" / "Gespeichert" before the total: every change saves
           at once, this says so (#197). Screen readers hear the `aria-live`
           text below instead. -->
      <div class="flex items-baseline gap-3">
        <LayoutSaveStatus
          :pending="writes.pending.value"
          :error="Boolean(errorMessage)"
        />
        <p
          v-if="loadState === 'ready' && rows.length > 0"
          class="font-numeric text-sm font-semibold tracking-[0.04em] text-highlighted tabular-nums"
        >
          {{ t('card.totalQuantity', { count: n(total, 'integer') }) }}
        </p>
      </div>
    </div>

    <p
      v-if="errorMessage"
      role="alert"
      class="text-sm text-error"
    >
      {{ errorMessage }}
    </p>
    <span
      class="sr-only"
      aria-live="polite"
    >{{ liveMessage }}</span>

    <!-- Skeletons in the shape of the flat rows: the selects' line and the
         printing's line, divided by a hairline. -->
    <div
      v-if="loadState === 'loading'"
      class="divide-y divide-default"
    >
      <div
        v-for="i in 2"
        :key="i"
        class="grid gap-2 py-3 first:pt-0 sm:grid-cols-2"
      >
        <USkeleton class="h-8 max-lg:h-11" />
        <USkeleton class="h-8 max-lg:h-11" />
        <USkeleton class="h-8" />
        <USkeleton class="h-8" />
      </div>
    </div>

    <div
      v-else-if="loadState === 'error'"
      class="flex flex-wrap items-center justify-between gap-2"
    >
      <p class="text-sm text-toned">
        {{ t('inventory.editor.loadFailed') }}
      </p>
      <UButton
        icon="i-lucide-refresh-cw"
        color="neutral"
        variant="outline"
        size="sm"
        class="tap-target"
        :label="t('common.retry')"
        @click="retry"
      />
    </div>

    <template v-else>
      <p
        v-if="rows.length === 0"
        class="text-sm text-muted"
      >
        {{ t('inventory.editor.notOwned') }}
      </p>

      <!-- Flat rows divided by a hairline: the panel is the surface, so a
           stack is no card of its own. The row the panel was opened from
           ("Liste") gets a 2px gold bar in the gutter, like the sidebar's
           active item (ADR 0016: gold marks "where you are"). -->
      <ul
        v-else
        class="divide-y divide-default"
      >
        <!-- The focused row's 2px bar: its colour is the background; the
             transparent border of the same width paints it in forced
             colors, which drop backgrounds. -->
        <li
          v-for="row in rows"
          :key="row.id"
          :data-row-id="row.id"
          :data-focused="row.id === focusRowId ? '' : undefined"
          class="relative py-3 first:pt-0 data-focused:before:absolute data-focused:before:-start-3 data-focused:before:inset-y-3 data-focused:before:w-0.5 data-focused:before:rounded-full data-focused:before:bg-secondary data-focused:before:border-s-2 data-focused:before:border-transparent data-focused:first:before:top-0"
        >
          <!-- Collection | stepper and remove; the printing below on the
               same grid, so collection and set code share a left edge. On
               phones each takes the whole line. -->
          <div class="grid gap-2 sm:grid-cols-2">
            <USelect
              data-collection-select
              :model-value="row.collectionId ?? NONE"
              :items="collectionItems"
              :aria-label="t('inventory.editor.collection', { collection: collectionLabel(row) })"
              size="sm"
              class="w-full min-w-0 max-lg:min-h-11"
              @update:model-value="(value: string) => moveRow(row, value)"
            />
            <div class="flex flex-wrap items-center justify-between gap-1">
              <CardQuantityStepper
                :model-value="row.quantity"
                :min="0"
                size="sm"
                :disabled="splitting.includes(row.id)"
                :input-label="t('inventory.editor.quantity', { collection: collectionLabel(row) })"
                :decrease-label="t('inventory.editor.decrease', { collection: collectionLabel(row) })"
                :increase-label="t('inventory.editor.increase', { collection: collectionLabel(row) })"
                @update:model-value="(value: number) => setQuantity(row, value)"
              />
              <LayoutRemoveButton
                :label="t('inventory.editor.remove', { collection: collectionLabel(row) })"
                size="sm"
                @click="requestRemove(row)"
              />
            </div>
          </div>

          <div
            data-printing-select
            class="mt-2"
          >
            <InventoryPrintingSelect
              :model-value="{ setCode: row.setCode, rarity: row.rarity }"
              :set-codes="setCodes"
              :loading="printingsLoading"
              :label="collectionLabel(row)"
              size="sm"
              @update:model-value="(value: StackPrinting) => setPrinting(row, value)"
            />
          </div>

          <p
            v-if="row.price || row.productId !== null"
            class="mt-2 text-xs text-muted"
            data-testid="stack-price"
          >
            {{ t('inventory.price.perCard') }}:
            <InventoryProductSelect
              v-if="row.products.length > 0 || row.productId !== null"
              :model-value="row.productId"
              :products="row.products"
              :price="row.price"
              :quantity="row.quantity"
              :label="collectionLabel(row, false)"
              @pick="(productId: number | null, copies: number) => setProduct(row, productId, copies)"
            />
            <span
              v-else-if="row.price"
              class="font-numeric text-sm font-semibold text-highlighted tabular-nums"
            >{{ priceText(row.price) }}</span>
          </p>

          <InventoryArtworkSelect
            v-if="artworks.length > 1 || (row.artworkDropped && artworks.length > 0)"
            :model-value="row.artworkId"
            :artworks="artworks"
            :label="collectionLabel(row)"
            class="mt-2"
            @update:model-value="(id: number | null) => setArtwork(row, id)"
          />

          <form
            v-if="editingNoteId === row.id"
            class="mt-2 space-y-2"
            @submit.prevent="saveNote(row)"
          >
            <UTextarea
              v-model="noteDraft"
              :rows="2"
              autoresize
              autofocus
              :aria-label="t('inventory.editor.noteFor', { collection: collectionLabel(row) })"
              class="w-full"
            />
            <div class="flex justify-end gap-2">
              <UButton
                type="button"
                color="neutral"
                variant="ghost"
                size="sm"
                class="tap-target"
                :label="t('common.cancel')"
                @click="cancelNote(row)"
              />
              <UButton
                type="submit"
                size="sm"
                class="tap-target"
                :label="t('common.save')"
              />
            </div>
          </form>
          <div
            v-else
            class="mt-2 flex items-start justify-between gap-2"
          >
            <p
              v-if="row.note"
              class="min-w-0 flex-1 self-center whitespace-pre-line break-words text-xs text-muted"
            >
              <span class="sr-only">{{ t('card.field.note') }}: </span>{{ row.note }}
            </p>
            <UButton
              data-note-button
              icon="i-lucide-notebook-pen"
              color="neutral"
              variant="ghost"
              size="xs"
              class="tap-target ms-auto shrink-0"
              :label="row.note ? t('inventory.editor.editNote') : t('inventory.editor.addNote')"
              @click="startNote(row)"
            />
          </div>
        </li>
      </ul>

      <p v-if="priceDate && rows.some(row => row.price)">
        <InventoryPriceSource :date="priceDate" />
      </p>

      <UDropdownMenu
        v-if="addItems.length > 0"
        :items="addItems"
        :content="{ align: 'start', onCloseAutoFocus: onAddMenuCloseAutoFocus }"
      >
        <UButton
          data-add-button
          icon="i-lucide-plus"
          color="neutral"
          variant="outline"
          size="sm"
          class="tap-target"
          :label="t('inventory.editor.addToCollection')"
        />
      </UDropdownMenu>
    </template>
  </section>
</template>
