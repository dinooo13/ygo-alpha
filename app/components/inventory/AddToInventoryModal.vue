<script setup lang="ts">
/**
 * "Karte hinzufügen": adds copies of a picked card (inventory picker,
 * catalog), optionally with their printing (set code + rarity, ADR 0034).
 * A card with several artworks also offers those (ADR 0041), starting with the
 * one already picked for the printing. Adding to a card's existing stack (same
 * collection, printing and artwork) merges into it (ADR 0017).
 * Owned copies are edited in the card's detail panel
 * (`InventoryOwnedCardEditor`, #135), not here.
 *
 * From the wishlist (#196, `wishedQuantity`) it starts at the wished copies
 * and offers to take the added ones off the wish; `saved` says how many were
 * added and whether to, and the wishlist page does the rest.
 */
import { artworkForNewCopies } from '~~/shared/artwork'
import type { ArtworkStack } from '~~/shared/artwork'
import type { StackPrinting } from '~~/shared/printing'

interface CatalogCardOption {
  id: number
  name: string
  nameDe?: string | null
  type: string
}

interface CollectionOption {
  id: string
  name: string
}

const props = defineProps<{
  open: boolean
  card: CatalogCardOption | null
  collections?: CollectionOption[]
  presetCollectionId?: string | null
  /** The copies to start with (the deck editor's shortfall, #178); 1 without it. */
  presetQuantity?: number
  /** Opened from the wishlist (#196): the copies wished for. */
  wishedQuantity?: number
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  saved: [result: { quantity: number, settleWish: boolean }]
}>()

const { t } = useI18n()
const count = useCount()
const { cardName, cardValue } = useCardText()
const apiError = useApiError()

const noCollectionValue = '__no_collection__'

const form = reactive({
  quantity: 1,
  collectionId: noCollectionValue,
  printing: { setCode: null, rarity: null } as StackPrinting,
  /** `undefined` = not picked here, so the server takes the printing's. */
  artworkId: undefined as number | null | undefined,
  note: '',
  settleWish: true,
})

const fromWishlist = computed(() => (props.wishedQuantity ?? 0) > 0)
/** The copies left on the wish after this add, when it is settled. */
const wishLeft = computed(() => Math.max(0, (props.wishedQuantity ?? 0) - form.quantity))
/** What ticking the box does; nothing to say while it is unticked. */
const settleDescription = computed(() => {
  if (!form.settleWish) {
    return undefined
  }
  return wishLeft.value > 0 ? count('inventory.addModal.wishLeft', wishLeft.value) : t('inventory.addModal.wishDone')
})

const { setCodes, artworks, loading: printingsLoading } = useCardPrintings(() => props.open ? props.card?.id ?? null : null)

// The user's copies of a card with several artworks, to show the artwork the
// new ones get without a pick. Not needed to save: the server applies the same
// rule.
const stacks = ref<ArtworkStack[]>([])
watch(artworks, async (list) => {
  stacks.value = []
  if (list.length < 2) {
    return
  }
  const { items } = await $fetch<{ items: ArtworkStack[] }>('/api/inventory', {
    query: { catalogCardId: props.card?.id, pageSize: 100 },
  }).catch(() => ({ items: [] }))
  if (artworks.value === list) {
    stacks.value = items
  }
})
const knownArtwork = computed(() => artworkForNewCopies(stacks.value, {
  collectionId: form.collectionId === noCollectionValue ? null : form.collectionId,
  ...form.printing,
}))

const isSubmitting = ref(false)
const errorMessage = ref('')

const collectionItems = computed(() => [
  { label: t('inventory.noCollection'), value: noCollectionValue },
  ...(props.collections ?? []).map(collection => ({
    label: collection.name,
    value: collection.id,
  })),
])

const openProxy = computed({
  get: () => props.open,
  set: value => emit('update:open', value),
})

watch(
  () => [props.open, props.card?.id] as const,
  () => {
    if (!props.open) {
      return
    }

    form.quantity = Math.max(1, props.presetQuantity ?? 1)
    form.collectionId = props.presetCollectionId ?? noCollectionValue
    form.printing = { setCode: null, rarity: null }
    form.artworkId = undefined
    form.note = ''
    form.settleWish = true
    errorMessage.value = ''
  },
  { immediate: true },
)

async function save() {
  const catalogCardId = props.card?.id
  if (!catalogCardId) {
    errorMessage.value = t('inventory.addModal.noCard')
    return
  }

  isSubmitting.value = true
  errorMessage.value = ''

  const payload = {
    catalog_card_id: catalogCardId,
    collection_id: form.collectionId === noCollectionValue ? null : form.collectionId,
    set_code: form.printing.setCode,
    rarity: form.printing.rarity,
    artwork_id: form.artworkId,
    quantity: form.quantity,
    note: form.note || null,
  }

  try {
    await $fetch('/api/inventory', {
      method: 'POST',
      body: payload,
    })

    emit('saved', { quantity: form.quantity, settleWish: fromWishlist.value && form.settleWish })
    openProxy.value = false
  }
  catch (error) {
    errorMessage.value = apiError(error, 'inventory.addModal.saveFailed')
  }
  finally {
    isSubmitting.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="openProxy"
    :title="t('inventory.addModal.addTitle')"
  >
    <template #body>
      <form
        class="space-y-4"
        @submit.prevent="save"
      >
        <div v-if="card">
          <p class="text-sm font-medium text-highlighted">
            {{ cardName(card) }}
          </p>
          <p class="text-xs text-muted">
            {{ cardValue('type', card.type) }}
          </p>
        </div>

        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField :label="t('card.field.quantity')">
            <CardQuantityStepper
              v-model="form.quantity"
              :min="1"
              size="md"
              name="quantity"
              :input-label="t('card.field.quantity')"
              :decrease-label="t('inventory.addModal.decrease')"
              :increase-label="t('inventory.addModal.increase')"
            />
          </UFormField>

          <UFormField :label="t('card.field.collection')">
            <USelect
              v-model="form.collectionId"
              :items="collectionItems"
              class="w-full"
            />
          </UFormField>
        </div>

        <UFormField
          :label="t('card.field.printing')"
          :hint="t('common.optional')"
          :description="t('inventory.printing.hint')"
        >
          <InventoryPrintingSelect
            v-model="form.printing"
            :set-codes="setCodes"
            :loading="printingsLoading"
            :label="t('card.field.printing')"
          />
        </UFormField>

        <UFormField
          v-if="artworks.length > 1"
          :label="t('card.field.artwork')"
          :hint="t('common.optional')"
          :description="form.artworkId === undefined && knownArtwork !== null ? t('inventory.artwork.known') : undefined"
        >
          <CardArtworkPicker
            :model-value="form.artworkId === undefined ? knownArtwork : form.artworkId"
            :artworks="artworks"
            :label="t('card.field.artwork')"
            @update:model-value="(id: number | null) => { form.artworkId = id }"
          />
        </UFormField>

        <UFormField :label="t('card.field.note')">
          <UTextarea
            v-model="form.note"
            name="note"
            :rows="3"
            class="w-full"
          />
        </UFormField>

        <UCheckbox
          v-if="fromWishlist"
          v-model="form.settleWish"
          name="settleWish"
          :label="t('inventory.addModal.settleWish')"
          :description="settleDescription"
        />

        <!-- Form-level: the card is picked before this modal opens, so there is
             no card field a "Bitte zuerst eine Karte auswählen." could describe. -->
        <p
          v-if="errorMessage"
          role="alert"
          class="text-sm text-error"
        >
          {{ errorMessage }}
        </p>

        <div class="flex justify-end gap-2">
          <UButton
            type="button"
            color="neutral"
            variant="ghost"
            :label="t('common.cancel')"
            @click="() => { openProxy = false }"
          />
          <UButton
            type="submit"
            icon="i-lucide-save"
            :loading="isSubmitting"
            :label="t('common.add')"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>
