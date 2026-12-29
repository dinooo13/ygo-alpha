<script setup lang="ts">
import type { LocationQueryRaw } from 'vue-router'
import { parseEuros } from '~~/shared/card-price'
import type { CardPrice } from '~~/shared/card-price'
import { isCardKind } from '~~/shared/card-kind'
import { INVENTORY_GALLERY_SORTS, inventoryCopiesFilter, UNASSIGNED_COLLECTION_ID } from '~~/shared/inventory'
import type { InventoryView } from '~~/shared/inventory'
import type { InventorySearchFilters } from '~/components/inventory/InventorySearchPanel.vue'
import type { MoveEntry } from '~/components/inventory/MoveCopiesModal.vue'
import type { CardDetailPreview, CardDetailSummary, OwnedPrinting } from '~/utils/card-detail'
import type { InventorySearchResultItem } from '~/utils/inventory-search-result'
import { apiErrorCode, apiErrorParams } from '~/utils/card-entry'
import { isPreviousHistoryEntry } from '~/utils/history-entry'
import { csvQueryValue, queryList } from '~/utils/query-list'
import { printingLabel, UNKNOWN_PRINTING_FILTER } from '~~/shared/printing'
import { isRarityKey } from '~~/shared/rarity'

interface InventoryItem {
  id: string
  catalogCardId: number
  collectionId: string | null
  quantity: number
  note: string | null
  cardName: string
  cardNameDe?: string | null
  cardType: string
  cardAttribute: string | null
  cardTextExcerpt: string | null
  cardTextExcerptDe?: string | null
  cardRetired?: boolean
  imageUrlSmall: string | null
  imageDe?: string | null
  /** The stack's set code and rarity key (ADR 0034); `null` = unknown. */
  setCode?: string | null
  rarity?: string | null
  setName?: string | null
  /** The picked artwork and its number (ADR 0041); `null` = the standard one. */
  artworkId?: number | null
  artworkNumber?: number | null
  /** What one copy costs (ADR 0043); null = no price. */
  price?: CardPrice | null
  /** The Cardmarket product picked for the copies (ADR 0044). */
  productId?: number | null
}

interface CatalogCard {
  id: number
  name: string
  nameDe?: string | null
  type: string
  imageUrlSmall?: string | null
}

interface SearchFilters extends InventorySearchFilters {
  q: string
  inText: boolean
  inNotes: boolean
  page: number
}

type SearchResultItem = InventorySearchResultItem

interface SearchResponse {
  items: SearchResultItem[]
  total: number
  page: number
  pageSize: number
}

interface SearchFacets {
  types: string[]
  attributes: string[]
  races: string[]
  levels: number[]
  sets: Array<{ id: string, name: string }>
  hasUnknownPrinting: boolean
  rarities: string[]
  hasUnknownRarity: boolean
}

function emptyFacets(): SearchFacets {
  return {
    types: [],
    attributes: [],
    races: [],
    levels: [],
    sets: [],
    hasUnknownPrinting: false,
    rarities: [],
    hasUnknownRarity: false,
  }
}

usePageTitle('inventory.title')

const { t, n, locale } = useI18n()
const { cardName } = useCardText()
const { priceText } = useCardPrice()
const count = useCount()

const route = useRoute()
const router = useRouter()
const page = ref(1)
const pageSize = 20
const isPickerOpen = ref(false)
const isEntryOpen = ref(false)
const selectedCard = ref<CatalogCard | null>(null)

// The URL is the single source of truth for the page's scope and view, so
// deep links, reloads and Back/Forward all restore them:
// - `?collectionId=` — a collection id or `__none__` (cards without one);
//   absent = all cards. Drives both views, the header and the presets.
// - `?view=list` ("Liste") or `?view=gallery` ("Galerie"); absent = the last
//   used view (the `inventory_view` cookie, #216), so every write below names
//   the view and a copied link keeps it. The former `view=overview`
//   ("Übersicht", before #135) is still accepted and rewritten on load.
// - `?card=<catalogCardId>` — the card's detail panel is open (#145), as
//   in the catalog. Opening it from a tile or row pushes a history entry, so
//   Back closes it and Forward opens it again; closing it goes back when the
//   previous entry is this view without the card, else (deep link, reload,
//   filters changed meanwhile) drops the param. An invalid value is dropped
//   on load.
// - The search (#148): `?q=` (the debounced text), `?inText=1` ("Auch im
//   Kartentext suchen", kept even without a text, as in the catalog),
//   `?kind=` / `type` / `attribute` / `race` / `level` / `set` (comma lists;
//   `set` holds set ids and `__unknown__`, ADR 0034) and `?sort=` (absent,
//   or one the shown view doesn't have = that view's default: "recently
//   changed" in the list, the name in the gallery).
// - "Mehr Filter" (#239): `?rarity=` (keys and `__unknown__`), `?copies=`
//   (`duplicates` / `singletons`), `?notes=1`, `?priceMin=` / `?priceMax=`
//   (euros) or `?noPrice=1`; and `?inNotes=1` ("Auch in Notizen suchen").
// - `?page=` — the shown view's page (#148); each view keeps its own counter,
//   the other one starts at 1 on a reload. Any filter or scope change goes
//   back to page 1.
// Search, facets and pages are written with `replace`, so they add no
// history entries. Other defaults are never written, and opening the plain
// page leaves it at `/inventory`.
// Patches build on the one still being navigated to, so two in a row (e.g.
// on load: a stale collection and the old view value) don't undo each other.
let pendingQuery: LocationQueryRaw | null = null
function currentQuery(): LocationQueryRaw {
  const current = pendingQuery ?? route.query
  return { ...current, view: parseView(current.view) ?? mode.value }
}
function setQuery(patch: LocationQueryRaw) {
  const query = { ...currentQuery(), ...patch }
  pendingQuery = query
  return router.replace({ query }).finally(() => {
    if (pendingQuery === query) {
      pendingQuery = null
    }
  })
}

const collectionId = computed({
  get: () => {
    const value = route.query.collectionId
    return typeof value === 'string' ? value : ''
  },
  set: (value: string) => {
    setQuery({ collectionId: value || undefined })
  },
})

function parseView(value: unknown): InventoryView | null {
  if (value === 'overview') {
    return 'gallery'
  }
  return value === 'list' || value === 'gallery' ? value : null
}

// The last used view, for a URL without one. Read from the cookie only once:
// Nuxt follows cookie changes from other tabs, which must not switch this one.
// With `refresh` the server renews the year on every page load. The client
// writes only a change: Safari keeps cookies set by scripts for just 7 days.
const viewCookie = useCookie<string | null>('inventory_view', { maxAge: 31_536_000, sameSite: 'lax', path: '/', refresh: true })
const lastView = ref(parseView(viewCookie.value) ?? 'list')

const mode = computed<InventoryView>({
  get: () => parseView(route.query.view) ?? lastView.value,
  set: (value) => {
    setQuery({ view: value })
  },
})

watch(mode, (value) => {
  lastView.value = value
  if (import.meta.server || viewCookie.value !== value) {
    viewCookie.value = value
  }
}, { immediate: true })

// A positive integer `?card=`, else `null`.
function parseCardParam(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    return null
  }
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

// Old links: `view=overview` → `view=gallery`; an invalid `card` is dropped.
onMounted(() => {
  const invalidCard = route.query.card !== undefined && parseCardParam(route.query.card) === null
  if (route.query.view === 'overview' || invalidCard) {
    setQuery(invalidCard ? { card: undefined } : {})
  }
})

// A positive integer `?page=`, else 1.
function queryPage(value: unknown): number {
  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 1
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1
}

// `?page=` belongs to the view it was written in (see the URL comment above).
const initialPage = queryPage(route.query.page)
page.value = mode.value === 'list' ? initialPage : 1

// `?priceMin=1.5` as the field shows it: "1,5" in German. Nothing if it is no price.
function queryPrice(value: unknown): string {
  if (typeof value !== 'string' || parseEuros(value) === null) {
    return ''
  }
  return locale.value === 'de' ? value.replace('.', ',') : value
}

const filters = ref<SearchFilters>({
  q: typeof route.query.q === 'string' ? route.query.q : '',
  inText: route.query.inText === '1',
  inNotes: route.query.inNotes === '1',
  kind: queryList(route.query.kind).filter(isCardKind),
  type: queryList(route.query.type),
  attribute: queryList(route.query.attribute),
  race: queryList(route.query.race),
  level: queryList(route.query.level).map(Number).filter(Number.isInteger),
  set: queryList(route.query.set),
  rarity: queryList(route.query.rarity).filter(key => key === UNKNOWN_PRINTING_FILTER || isRarityKey(key)),
  copies: inventoryCopiesFilter(route.query.copies),
  notes: route.query.notes === '1',
  noPrice: route.query.noPrice === '1',
  priceMin: queryPrice(route.query.priceMin),
  priceMax: queryPrice(route.query.priceMax),
  // Without `recent`: that is the list's default, so unset.
  sort: INVENTORY_GALLERY_SORTS.find(sort => sort === route.query.sort),
  page: mode.value === 'gallery' ? initialPage : 1,
})

// The typed fields are debounced (~300ms) before they drive either fetch, while
// the inputs stay bound directly to `filters` for instant feedback. A deep link
// starts with its values, so SSR already fetches the filtered data.
const typed = () => ({ q: filters.value.q, priceMin: filters.value.priceMin, priceMax: filters.value.priceMax })
const debounced = ref(typed())
const debouncedQ = computed(() => debounced.value.q)
let typedTimeout: ReturnType<typeof setTimeout> | undefined
watch(typed, (value) => {
  clearTimeout(typedTimeout)
  typedTimeout = setTimeout(() => {
    debounced.value = value
  }, 300)
}, { deep: true })

// The panel's filters as both views' APIs and the URL take them; `undefined` = not set.
function priceQueryValue(text: string): string | undefined {
  const cents = filters.value.noPrice ? null : parseEuros(text)
  return cents === null ? undefined : String(cents / 100)
}
const facetQuery = computed(() => ({
  kind: csvQueryValue(filters.value.kind),
  type: csvQueryValue(filters.value.type),
  attribute: csvQueryValue(filters.value.attribute),
  race: csvQueryValue(filters.value.race),
  level: csvQueryValue(filters.value.level),
  set: csvQueryValue(filters.value.set),
  rarity: csvQueryValue(filters.value.rarity),
  copies: filters.value.copies,
  notes: filters.value.notes ? '1' : undefined,
  noPrice: filters.value.noPrice ? '1' : undefined,
  priceMin: priceQueryValue(debounced.value.priceMin),
  priceMax: priceQueryValue(debounced.value.priceMax),
}))

// What both views fetch by: "Liste" takes the same text, filters and sorts as
// "Galerie" (#145), plus its own default, recently changed first (#216).
const sharedQuery = computed(() => ({
  ...facetQuery.value,
  q: debouncedQ.value || undefined,
  inText: filters.value.inText ? 1 : undefined,
  inNotes: filters.value.inNotes ? 1 : undefined,
  collectionId: collectionId.value || undefined,
}))
const listQuery = computed(() => ({
  ...sharedQuery.value,
  sort: filters.value.sort ?? 'recent',
  page: page.value,
  pageSize,
}))

const { data, pending, refresh } = await useFetch<{ items: InventoryItem[], total: number }>('/api/inventory', {
  query: listQuery,
  default: () => ({ items: [], total: 0 }),
  watch: [listQuery],
})

const items = computed(() => data.value.items)
const total = computed(() => data.value.total)
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))

// Shared (same `useCollections` key) with the collection menu, the add modal
// and the dashboard, so one refresh after creating a collection or assigning
// a card updates all of them (UX review #4).
const {
  data: collectionsResponse,
  refresh: refreshCollections,
  status: collectionsStatus,
} = await useCollections()
const collectionOptions = computed(() => collectionsResponse.value.items)
const allCardsCount = computed(() => collectionsResponse.value.allCount ?? 0)
// Both counts sum quantities, so the difference is the copies without one.
const unassignedCount = computed(() => Math.max(
  0,
  allCardsCount.value - collectionOptions.value.reduce((sum, c) => sum + c.cardCount, 0),
))

const isUnassigned = computed(() => collectionId.value === UNASSIGNED_COLLECTION_ID)
const activeCollection = computed(() => collectionOptions.value.find(c => c.id === collectionId.value) ?? null)
const headerTitle = computed(() => activeCollection.value?.name ?? (isUnassigned.value ? t('inventory.noCollection') : t('inventory.scope.all')))
const headerCount = computed(() => {
  if (activeCollection.value) {
    return activeCollection.value.cardCount
  }
  return isUnassigned.value ? unassignedCount.value : allCardsCount.value
})
// Only of the shown scope, like the count; the filters don't change either.
const headerValue = computed(() => {
  if (activeCollection.value) {
    return activeCollection.value.value
  }
  return isUnassigned.value ? collectionsResponse.value.unassignedValue : collectionsResponse.value.allValue
})

// A stale `?collectionId=` (deleted elsewhere, or a foreign id) falls back to
// all cards once the collection list is known.
function dropStaleCollection() {
  const id = collectionId.value
  if (
    id
    && id !== UNASSIGNED_COLLECTION_ID
    && collectionsStatus?.value === 'success'
    && !collectionOptions.value.some(c => c.id === id)
  ) {
    setQuery({ collectionId: undefined })
  }
}
onMounted(dropStaleCollection)
watch([collectionId, collectionOptions, () => collectionsStatus?.value], dropStaleCollection)

function onCollectionsChanged() {
  refreshCollections()
}

async function onCollectionDeleted() {
  await Promise.all([refresh(), refreshCollections(), refreshSearch()])
}

// A "Liste" row's collection as text; hidden when the page is scoped to one
// collection (or to none) anyway.
function rowCollectionLabel(item: InventoryItem): string {
  if (!item.collectionId) {
    return t('inventory.noCollection')
  }
  return collectionOptions.value.find(c => c.id === item.collectionId)?.name ?? t('inventory.breakdown.unnamedCollection')
}

// Any filter or scope change resets both views back to page 1.
watch([debouncedQ, collectionId], () => {
  page.value = 1
  filters.value.page = 1
})
watch(() => JSON.stringify([facetQuery.value, filters.value.inText, filters.value.inNotes, filters.value.sort]), () => {
  page.value = 1
  filters.value.page = 1
})

// The search state and the shown view's page go into the URL (#148, see the
// URL comment above). `setQuery` builds on a patch still being navigated to,
// so this can't undo the load-time view/card rewrite.
watch(
  () => JSON.stringify([
    facetQuery.value,
    debouncedQ.value,
    filters.value.inText,
    filters.value.inNotes,
    filters.value.sort,
    mode.value,
    page.value,
    filters.value.page,
  ]),
  () => {
    const shownPage = mode.value === 'gallery' ? filters.value.page : page.value
    setQuery({
      ...facetQuery.value,
      q: debouncedQ.value.trim() || undefined,
      inText: filters.value.inText ? '1' : undefined,
      inNotes: filters.value.inNotes ? '1' : undefined,
      sort: filters.value.sort,
      page: shownPage > 1 ? String(shownPage) : undefined,
    })
  },
  { flush: 'post' },
)

// Whether any of the panel's filters is set. While prices are off, those by
// price do nothing (ADR 0043).
const pricesShown = computed(() => Boolean(collectionsResponse.value.priceDate))
const hasActiveFacets = computed(() => {
  const { noPrice, priceMin, priceMax, ...others } = facetQuery.value
  return Object.values(others).some(Boolean) || (pricesShown.value && Boolean(noPrice || priceMin || priceMax))
})

// Search text or facets (not the collection, which is the page's scope).
const hasActiveSearchFilters = computed(() => Boolean(filters.value.q) || hasActiveFacets.value)

// Same, but including the collection scope — used for the Galerie empty
// state ("leer" vs. "keine Treffer"). Both views filter, so a filter never
// switches the view (#145).
const hasAnyFilter = computed(() => hasActiveSearchFilters.value || Boolean(collectionId.value))

const searchPageSize = 24
// Note: in "Galerie" a collection keeps every card with at least one matching
// copy in it, and the totals/breakdown still span all collections — "Liste"
// filters row by row (see server/utils/inventory-search.ts vs. inventory.ts).
const searchQuery = computed(() => ({
  ...sharedQuery.value,
  sort: filters.value.sort ?? 'name',
  page: filters.value.page,
  pageSize: searchPageSize,
}))

const {
  data: searchData,
  pending: searchPending,
  error: searchError,
  refresh: refreshSearch,
} = await useFetch<SearchResponse>('/api/inventory/search', {
  query: searchQuery,
  default: () => ({ items: [], total: 0, page: 1, pageSize: searchPageSize }),
  watch: [searchQuery],
})

const searchItems = computed<SearchResultItem[]>(() => searchData.value?.items ?? [])
const searchTotal = computed(() => searchData.value?.total ?? 0)
const searchPageCount = computed(() => Math.max(1, Math.ceil(searchTotal.value / searchPageSize)))

// A `?page=` past the end (cards removed since, an old link) shows the last
// page instead of an empty one without pagination. After mount, so SSR and
// hydration render the same page.
function clampPages() {
  if (!pending?.value && page.value > pageCount.value) {
    page.value = pageCount.value
  }
  if (!searchPending?.value && !searchError?.value && filters.value.page > searchPageCount.value) {
    filters.value.page = searchPageCount.value
  }
}
onMounted(clampPages)
watch(() => [pageCount.value, pending?.value, searchPageCount.value, searchPending?.value], clampPages)

const { data: facetsData, refresh: refreshFacets } = await useFetch<SearchFacets>('/api/inventory/search/facets', {
  default: emptyFacets,
})

const facets = computed<SearchFacets>(() => ({
  types: facetsData.value?.types ?? [],
  attributes: facetsData.value?.attributes ?? [],
  races: facetsData.value?.races ?? [],
  levels: facetsData.value?.levels ?? [],
  sets: facetsData.value?.sets ?? [],
  hasUnknownPrinting: facetsData.value?.hasUnknownPrinting ?? false,
  rarities: facetsData.value?.rarities ?? [],
  hasUnknownRarity: facetsData.value?.hasUnknownRarity ?? false,
}))

function openAdd(card: CatalogCard) {
  selectedCard.value = card
  isPickerOpen.value = false
  isEntryOpen.value = true
}

async function refreshAll() {
  await Promise.all([refresh(), refreshCollections(), refreshSearch(), refreshFacets()])
}

// After each write to a card (detail panel, "Karte hinzufügen"): one refresh
// of everything on the page once a burst of edits ("+ + +") has settled.
let refreshTimer: ReturnType<typeof setTimeout> | undefined
function scheduleRefresh(catalogCardId: number) {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined
    refreshAll()
    // A failed load keeps the rows as they were selected.
    refreshSelected(catalogCardId).catch(() => {})
  }, 150)
}
onBeforeUnmount(() => {
  clearTimeout(refreshTimer)
  clearTimeout(typedTimeout)
})

// The card detail panel (#88, #135): the same overlay with the same editor
// from a "Galerie" tile and from a "Liste" row. It always shows all the
// card's rows; from a row, that row is highlighted. `?card=` drives it
// (#145): see the URL comment above.
interface DetailContext {
  cardId: number
  preview: CardDetailPreview | null
  focusRowId: string | null
}

const detailCardId = computed(() => parseCardParam(route.query.card))
// What the page knew when it opened the panel itself (a tile or a row).
const detailContext = ref<DetailContext | null>(null)
// What the panel shows. Not cleared on close: the overlay keeps its content
// during the close animation.
const shownDetail = ref<DetailContext | null>(null)
// The printings the editor in the panel lists, for the panel's image; null while it loads them.
const ownedPrintings = ref<OwnedPrinting[] | null>(null)

function previewFromListItem(item: InventoryItem): CardDetailPreview {
  return {
    name: item.cardName,
    nameDe: item.cardNameDe,
    type: item.cardType,
    attribute: item.cardAttribute,
    level: null,
    atk: null,
    def: null,
    imageSmall: item.imageUrlSmall,
    imageDe: item.imageDe,
    artworkId: item.artworkId,
  }
}

// The tile shows the artwork most copies have.
function previewFromTile(item: SearchResultItem): CardDetailPreview {
  return item.artwork
    ? { ...item, imageSmall: item.artwork.imageSmall, imageLarge: item.artwork.imageLarge, imageDe: item.artwork.imageDe, artworkId: item.artwork.id }
    : item
}

// A deep link or Back/Forward: a preview from what the page already shows,
// if the card is on it (the overlay loads the rest itself).
function loadedPreview(cardId: number): CardDetailPreview | null {
  const tile = searchItems.value.find(item => item.catalogCardId === cardId)
  if (tile) {
    return previewFromTile(tile)
  }
  const row = items.value.find(item => item.catalogCardId === cardId)
  return row ? previewFromListItem(row) : null
}

watch(detailCardId, (id) => {
  if (id === null) {
    return
  }
  const context = detailContext.value?.cardId === id ? detailContext.value : null
  shownDetail.value = {
    cardId: id,
    preview: context?.preview ?? loadedPreview(id),
    focusRowId: context?.focusRowId ?? null,
  }
}, { immediate: true })

function openDetail(context: DetailContext) {
  detailContext.value = context
  // Push, not replace: Back closes the panel.
  router.push({ query: { ...currentQuery(), card: String(context.cardId) } })
}

// Goes back only when the previous history entry is this view without the
// card (the entry `openDetail` pushed, also after Back → Forward, #148); a
// deep link, a reload or filters changed meanwhile replace the URL instead,
// so closing never leaves the page or leaves a duplicate entry behind.
function closeDetail() {
  const query = currentQuery()
  delete query.card
  // The plain page doesn't name its view, the entry pushed from it does.
  const previous = [query, { ...query, view: undefined }]
  if (previous.some(entry => isPreviousHistoryEntry(router, { path: route.path, query: entry }))) {
    router.back()
  }
  else {
    setQuery({ card: undefined })
  }
}

const isDetailOpen = computed({
  get: () => detailCardId.value !== null,
  set: (value: boolean) => {
    if (!value) {
      closeDetail()
    }
  },
})

// The removal question names the card: the overlay's card (the preview, then
// the loaded detail, so also a deep-linked card that isn't on this page), else
// the overlay's generic title while nothing is known yet.
function detailCardLabel(card: CardDetailSummary | null): string {
  return card ? cardName(card) : t('card.detail.fallbackTitle')
}

function openFromGallery(item: SearchResultItem) {
  openDetail({ cardId: item.catalogCardId, preview: previewFromTile(item), focusRowId: null })
}

function openFromList(item: InventoryItem) {
  openDetail({ cardId: item.catalogCardId, preview: previewFromListItem(item), focusRowId: item.id })
}

// --- Verschieben -------------------------------------------------------------
// A "Liste" row moves some or all of its copies; "Auswählen" turns the list
// into a selection whose whole stacks move together (`MoveCopiesModal`). The
// selection holds the rows themselves, so it survives paging and a refresh.

const isSelecting = ref(false)
const selection = ref<Record<string, InventoryItem>>({})
const selectedCount = computed(() => Object.keys(selection.value).length)
const isMoveOpen = ref(false)
const moveEntries = ref<MoveEntry[]>([])

function moveEntryFor(item: InventoryItem): MoveEntry {
  return {
    ownedCardId: item.id,
    // Two printings, artworks or products of one card in one collection are two
    // stacks: the name tells them apart in the move dialog (ADR 0034, 0041, 0044).
    name: [
      cardName({ name: item.cardName, nameDe: item.cardNameDe }),
      printingLabel({ setCode: item.setCode ?? null, rarity: item.rarity ?? null }),
      item.artworkNumber ? t('card.artwork.number', { number: n(item.artworkNumber, 'integer') }) : null,
      item.productId && item.price ? priceText(item.price) : null,
    ].filter(Boolean).join(' · '),
    quantity: item.quantity,
    collectionId: item.collectionId,
  }
}

function openMove(entries: MoveEntry[]) {
  moveEntries.value = entries
  isMoveOpen.value = true
}

function toggleSelected(item: InventoryItem) {
  const { [item.id]: removed, ...rest } = selection.value
  selection.value = removed ? rest : { ...rest, [item.id]: item }
}

function selectPage() {
  selection.value = { ...selection.value, ...Object.fromEntries(items.value.map(item => [item.id, item])) }
}

function stopSelecting() {
  isSelecting.value = false
  selection.value = {}
}

// The selection belongs to the scope it was made in.
watch(collectionId, () => {
  selection.value = {}
})

async function onMoved() {
  stopSelecting()
  await refreshAll()
}

// A write to a card can change its selected rows, also ones that aren't on the
// shown page (an edited row jumps to the first one). They are loaded again, so
// "Löschen" asks about the copies there are now; rows that are gone or left the
// page's collection leave the selection.
async function refreshSelected(catalogCardId: number) {
  if (!Object.values(selection.value).some(row => row.catalogCardId === catalogCardId)) {
    return
  }
  const { items: rows } = await $fetch<{ items: InventoryItem[] }>('/api/inventory', {
    query: { catalogCardId, collectionId: collectionId.value || undefined, pageSize: 100 },
  })
  const current = new Map(rows.map(row => [row.id, row]))
  selection.value = Object.fromEntries(Object.values(selection.value)
    .map(row => row.catalogCardId === catalogCardId ? current.get(row.id) : row)
    .filter(row => row !== undefined)
    .map(row => [row.id, row]))
}

const { confirm } = useConfirm()
const toast = useToast()
const apiError = useApiError()
const isDeleting = ref(false)

function deleteCounts(entries: number, copies: number) {
  return { entries: count('inventory.delete.entries', entries), copies: count('inventory.delete.copies', copies) }
}

// Deletes the selected rows with all their copies, in one request (all or
// nothing). An error keeps the selection.
async function deleteSelection() {
  const rows = Object.values(selection.value)
  const confirmed = await confirm({
    title: t('inventory.delete.title'),
    description: t('inventory.delete.confirm', deleteCounts(rows.length, rows.reduce((sum, row) => sum + row.quantity, 0))),
  })
  if (!confirmed) {
    return
  }

  isDeleting.value = true
  try {
    const deleted = await $fetch<{ entries: number, copies: number }>('/api/inventory/delete', {
      method: 'POST',
      body: { ownedCardIds: rows.map(row => row.id) },
    })
    toast.add({
      title: t('inventory.delete.success', deleteCounts(deleted.entries, deleted.copies)),
      icon: 'i-lucide-check',
      color: 'success',
    })
    stopSelecting()
    await refreshAll()
  }
  catch (error) {
    toast.add({ title: apiError(error, 'inventory.delete.failed'), color: 'error' })
    // Rows deleted elsewhere have no checkbox any more: only they leave the
    // selection, so the rest can be deleted.
    if (apiErrorCode(error) === 'owned_cards_not_found') {
      const missing = apiErrorParams(error).ids as string[]
      selection.value = Object.fromEntries(Object.entries(selection.value).filter(([id]) => !missing.includes(id)))
      await refreshAll()
    }
  }
  finally {
    isDeleting.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <LayoutPageHeader
      :title="headerTitle"
      truncate
    >
      <template #description>
        <span class="inline-flex flex-wrap items-center gap-2">
          {{ count('inventory.cardCount', headerCount) }}
          <SharingVisibilityBadge
            v-if="activeCollection"
            :visibility="activeCollection.visibility"
            hide-private
          />
        </span>
        <InventoryValueSummary
          v-if="collectionsResponse.priceDate && headerValue && headerCount > 0"
          :value="headerValue"
          :date="collectionsResponse.priceDate"
          class="mt-1"
        />
      </template>

      <template #actions>
        <UButton
          :to="{ path: '/inventory/quick-entry', query: activeCollection ? { collectionId: activeCollection.id } : undefined }"
          icon="i-lucide-zap"
          color="neutral"
          variant="outline"
          :label="t('inventory.actions.quickEntry')"
        />
        <UButton
          icon="i-lucide-plus"
          :label="t('inventory.actions.addCard')"
          @click="() => { isPickerOpen = true }"
        />
        <InventoryBackupMenu
          :empty="allCardsCount === 0"
          @imported="onMoved"
        />
      </template>
    </LayoutPageHeader>

    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <CollectionsCollectionActions
          v-model="collectionId"
          :collections="collectionOptions"
          :all-count="allCardsCount"
          :unassigned-count="unassignedCount"
          @changed="onCollectionsChanged"
          @deleted="onCollectionDeleted"
          @filled="onMoved"
        />

        <div class="flex flex-wrap items-center gap-2">
          <UButton
            v-if="mode === 'list'"
            icon="i-lucide-list-checks"
            color="neutral"
            :variant="isSelecting ? 'subtle' : 'outline'"
            :label="t('inventory.select.toggle')"
            :aria-pressed="isSelecting"
            @click="() => { isSelecting ? stopSelecting() : (isSelecting = true) }"
          />

          <UFieldGroup>
            <UButton
              :label="t('inventory.view.list')"
              :color="mode === 'list' ? 'primary' : 'neutral'"
              :variant="mode === 'list' ? 'subtle' : 'outline'"
              :aria-pressed="mode === 'list'"
              @click="() => { mode = 'list' }"
            />
            <UButton
              :label="t('inventory.view.gallery')"
              :color="mode === 'gallery' ? 'primary' : 'neutral'"
              :variant="mode === 'gallery' ? 'subtle' : 'outline'"
              :aria-pressed="mode === 'gallery'"
              @click="() => { mode = 'gallery' }"
            />
          </UFieldGroup>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
        <UInput
          v-model="filters.q"
          icon="i-lucide-search"
          :placeholder="t('inventory.search.placeholder')"
          :aria-label="t('inventory.search.label')"
          class="w-full max-w-xl sm:w-auto sm:min-w-64 sm:flex-1"
        />
        <UCheckbox
          v-model="filters.inText"
          :label="t('inventory.search.inText')"
        />
        <UCheckbox
          v-model="filters.inNotes"
          :label="t('inventory.search.inNotes')"
        />
      </div>
    </div>

    <!-- Filterleiste ist modusunabhängig sichtbar (UX review #16) — vorher
         verschwand sie kommentarlos beim Wechsel auf "Liste". -->
    <InventorySearchPanel
      v-model:filters="filters"
      :facets="facets"
      :view="mode"
      :prices="pricesShown"
    />

    <!-- Galerie: aggregated, faceted inventory-wide search -->
    <div
      v-if="mode === 'gallery'"
      class="space-y-4"
    >
      <!-- Skeletons only before there is anything to show: a refresh after
           an edit in the detail panel keeps the tiles (and so the tile the
           panel returns focus to). -->
      <div
        v-if="searchPending && searchItems.length === 0"
        class="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4"
      >
        <USkeleton
          v-for="i in 12"
          :key="i"
          class="aspect-[59/86] rounded-lg"
        />
      </div>

      <div
        v-else-if="searchError || searchItems.length === 0"
        class="panel overflow-hidden"
      >
        <UAlert
          v-if="searchError"
          color="error"
          variant="subtle"
          :title="t('inventory.gallery.loadFailed')"
          :description="t('inventory.gallery.tryAgain')"
          class="m-4"
        >
          <template #actions>
            <UButton
              icon="i-lucide-refresh-cw"
              :label="t('common.retry')"
              color="error"
              variant="outline"
              @click="() => refreshSearch()"
            />
          </template>
        </UAlert>

        <LayoutEmptyState
          v-else-if="!hasAnyFilter"
          icon="i-lucide-archive"
          :title="t('inventory.gallery.empty')"
          :description="t('inventory.emptyDescription')"
          :bordered="false"
        >
          <template #actions>
            <UButton
              icon="i-lucide-plus"
              :label="t('inventory.actions.addCard')"
              @click="() => { isPickerOpen = true }"
            />
          </template>
        </LayoutEmptyState>

        <LayoutEmptyState
          v-else
          icon="i-lucide-search-x"
          :title="t('inventory.gallery.noMatches')"
          :description="t('inventory.gallery.noMatchesDescription')"
          :bordered="false"
        />
      </div>

      <div
        v-else
        class="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4"
        :aria-busy="searchPending || undefined"
      >
        <InventoryCardTile
          v-for="result in searchItems"
          :key="result.catalogCardId"
          :item="result"
          @open="openFromGallery(result)"
        />
      </div>

      <div
        v-if="searchTotal > searchPageSize"
        class="flex justify-end"
      >
        <UPagination
          v-model:page="filters.page"
          :total="searchTotal"
          :items-per-page="searchPageSize"
          :page-count="searchPageCount"
        />
      </div>
    </div>

    <!-- Liste: one row per card and collection, for reading; a row opens
         the card's detail panel. -->
    <div
      v-else
      class="space-y-4"
    >
      <div
        v-if="isSelecting"
        class="flex flex-wrap items-center justify-between gap-3 panel p-3"
        role="region"
        :aria-label="t('inventory.select.bar')"
      >
        <p
          class="text-sm font-medium text-highlighted"
          aria-live="polite"
        >
          {{ count('inventory.select.count', selectedCount) }}
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :label="t('inventory.select.page')"
            :disabled="items.length === 0"
            @click="selectPage"
          />
          <UButton
            icon="i-lucide-folder-input"
            :label="t('inventory.move.toCollection')"
            :disabled="selectedCount === 0"
            @click="() => openMove(Object.values(selection).map(moveEntryFor))"
          />
          <UButton
            icon="i-lucide-trash-2"
            color="error"
            variant="outline"
            :label="t('common.delete')"
            :disabled="selectedCount === 0"
            :loading="isDeleting"
            @click="deleteSelection"
          />
          <UButton
            color="neutral"
            variant="outline"
            :label="t('common.cancel')"
            @click="stopSelecting"
          />
        </div>
      </div>

      <div class="panel overflow-hidden">
        <ul
          v-if="pending && items.length === 0"
          class="divide-y divide-default"
          aria-busy="true"
          :aria-label="t('inventory.list.loading')"
        >
          <li
            v-for="i in 5"
            :key="i"
            class="flex items-center gap-3 px-4 py-3"
          >
            <USkeleton class="aspect-[59/86] w-16 shrink-0 rounded sm:w-12" />
            <div class="flex-1 space-y-2">
              <USkeleton class="h-4 w-1/2" />
              <USkeleton class="h-3 w-1/3" />
            </div>
          </li>
        </ul>

        <LayoutEmptyState
          v-else-if="items.length === 0 && (debouncedQ || hasActiveFacets)"
          icon="i-lucide-search-x"
          :title="t('inventory.list.noMatches')"
          :description="t('inventory.list.noMatchesDescription')"
          :bordered="false"
        />

        <LayoutEmptyState
          v-else-if="items.length === 0 && isUnassigned"
          icon="i-lucide-archive"
          :title="t('inventory.list.noUnassigned')"
          :description="t('inventory.list.noUnassignedDescription')"
          :bordered="false"
        />

        <LayoutEmptyState
          v-else-if="items.length === 0"
          icon="i-lucide-archive"
          :title="collectionId ? t('inventory.list.emptyCollection') : t('inventory.list.empty')"
          :description="t('inventory.emptyDescription')"
          :bordered="false"
        >
          <template #actions>
            <UButton
              icon="i-lucide-plus"
              :label="t('inventory.actions.addCard')"
              @click="() => { isPickerOpen = true }"
            />
          </template>
        </LayoutEmptyState>

        <ul
          v-else
          class="divide-y divide-default"
          :aria-busy="pending || undefined"
        >
          <InventoryListRow
            v-for="item in items"
            :key="item.id"
            :item="item"
            :collection-label="rowCollectionLabel(item)"
            :show-collection="!collectionId"
            :selectable="isSelecting"
            :selected="Boolean(selection[item.id])"
            @open="openFromList(item)"
            @move="openMove([moveEntryFor(item)])"
            @toggle="toggleSelected(item)"
          />
        </ul>
      </div>

      <div
        v-if="total > pageSize"
        class="flex justify-end"
      >
        <UPagination
          v-model:page="page"
          :total="total"
          :items-per-page="pageSize"
          :page-count="pageCount"
        />
      </div>
    </div>

    <UModal
      v-model:open="isPickerOpen"
      :title="t('inventory.picker.title')"
    >
      <template #body>
        <InventoryCatalogCardPicker @select="openAdd" />
      </template>
    </UModal>

    <InventoryMoveCopiesModal
      v-model:open="isMoveOpen"
      :entries="moveEntries"
      :collections="collectionOptions"
      @moved="onMoved"
    />

    <InventoryAddToInventoryModal
      v-model:open="isEntryOpen"
      :card="selectedCard"
      :collections="collectionOptions"
      :preset-collection-id="activeCollection?.id ?? null"
      @saved="() => scheduleRefresh(selectedCard!.id)"
    />

    <CardDetailModal
      v-model:open="isDetailOpen"
      :card-id="shownDetail?.cardId ?? null"
      :preview="shownDetail?.preview ?? null"
      :owned-printings="ownedPrintings"
      variant="inventory"
    >
      <template #context="{ card }">
        <InventoryOwnedCardEditor
          v-if="shownDetail"
          :key="shownDetail.cardId"
          :catalog-card-id="shownDetail.cardId"
          :card-label="detailCardLabel(card)"
          :collections="collectionOptions"
          :focus-row-id="shownDetail.focusRowId"
          :after-write="scheduleRefresh"
          @printings="ownedPrintings = $event"
        />
      </template>
      <template #actions="{ card }">
        <CardMarketLink
          v-if="card"
          :name="card.name"
          :display-name="cardName(card)"
          size="md"
          variant="outline"
        />
        <UButton
          v-if="shownDetail"
          :to="`/catalog?card=${shownDetail.cardId}`"
          icon="i-lucide-book-open"
          :label="t('inventory.preview.openInCatalog')"
          color="neutral"
          variant="outline"
          class="tap-target"
        />
      </template>
    </CardDetailModal>
  </div>
</template>
