<script setup lang="ts">
/**
 * "Inventar importieren": pick the CSV file of an export (ADR 0048), see what
 * the import would do and which lines it can't read, then import. The server
 * works all of that out; the `token` of its preview makes sure that the import
 * does what was shown and nothing else.
 */
import { INVENTORY_IMPORT_MAX_BYTES } from '~~/shared/inventory-file'
import type { ImportDifference, ImportEntry, ImportRemark, InventoryImportPreview, InventoryImportResult } from '~~/shared/inventory-file'
import { printingLabel } from '~~/shared/printing'
import { apiErrorCode } from '~/utils/card-entry'
import { readTextFile } from '~/utils/text-file'

const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ imported: [] }>()

const { t, n } = useI18n()
const { cardName } = useCardText()
const count = useCount()
const toast = useToast()
const apiError = useApiError()

const fileInput = ref<HTMLInputElement | null>(null)
const fileName = ref('')
const preview = ref<InventoryImportPreview | null>(null)
const updateDifferent = ref(false)
const errorMessage = ref('')
const isChecking = ref(false)
const isImporting = ref(false)
let text = ''
/** Goes up with every opening and every file, so that a late answer for an earlier one is dropped. */
let session = 0

function reset() {
  session += 1
  isChecking.value = false
  fileName.value = ''
  preview.value = null
  updateDifferent.value = false
  errorMessage.value = ''
  text = ''
}
watch(open, value => value && reset())

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) {
    return
  }
  reset()
  fileName.value = file.name
  const current = session
  try {
    if (file.size > INVENTORY_IMPORT_MAX_BYTES) {
      errorMessage.value = t('inventory.import.fileTooLarge')
      return
    }
    const content = await readTextFile(file)
    if (current === session) {
      text = content
      await check()
    }
  }
  catch {
    if (current === session) {
      errorMessage.value = t('inventory.import.fileUnreadable')
    }
  }
  finally {
    // The same file can be picked again after it was corrected.
    input.value = ''
  }
}

async function check() {
  const current = session
  isChecking.value = true
  try {
    const answer = await $fetch<InventoryImportPreview>('/api/inventory/import/preview', { method: 'POST', body: { text } })
    if (current === session) {
      preview.value = answer
    }
  }
  catch (error) {
    if (current === session) {
      preview.value = null
      errorMessage.value = apiError(error, 'inventory.import.checkFailed')
    }
  }
  finally {
    if (current === session) {
      isChecking.value = false
    }
  }
}

const toWrite = computed(() => preview.value
  ? preview.value.added.total + (updateDifferent.value ? preview.value.different.total : 0)
  : 0)

async function submit() {
  if (!preview.value || toWrite.value === 0 || isChecking.value || isImporting.value) {
    return
  }
  const current = session
  isImporting.value = true
  errorMessage.value = ''
  try {
    const result = await $fetch<InventoryImportResult>('/api/inventory/import', {
      method: 'POST',
      body: { text, token: preview.value.token, updateDifferent: updateDifferent.value },
    })
    toast.add({
      title: count('inventory.import.success', result.added + result.updated),
      icon: 'i-lucide-check',
      color: 'success',
    })
    emit('imported')
    if (current === session) {
      open.value = false
    }
  }
  catch (error) {
    const message = apiError(error, 'inventory.import.failed')
    if (!open.value || current !== session) {
      // The dialog was closed meanwhile.
      toast.add({ title: message, color: 'error' })
      return
    }
    errorMessage.value = message
    if (apiErrorCode(error) === 'import_outdated') {
      await check()
    }
  }
  finally {
    isImporting.value = false
  }
}

function entryDetails(entry: ImportEntry): string {
  return [
    printingLabel(entry),
    entry.artworkNumber ? t('card.artwork.number', { number: n(entry.artworkNumber, 'integer') }) : null,
    entry.productId ? t('inventory.price.product.number', { id: entry.productId }) : null,
    entry.collection ?? t('inventory.noCollection'),
  ].filter(Boolean).join(' · ')
}

function differenceText(entry: ImportDifference): string {
  return [
    entry.quantity !== entry.ownedQuantity
      ? t('inventory.import.different.quantity', { from: n(entry.ownedQuantity, 'integer'), to: n(entry.quantity, 'integer') })
      : null,
    entry.note !== 'same' ? t(`inventory.import.different.note.${entry.note}`) : null,
  ].filter(Boolean).join(' · ')
}

function remarkText(kind: 'problem' | 'notice', { code, value, card }: ImportRemark<string>): string {
  // These two values are numbers to read, the others are quoted from the file.
  const shown = code === 'quantity_large' || code === 'same_entry' ? n(Number(value), 'integer') : value
  const text = t(`inventory.import.${kind}.${code}`, { value: shown })
  return card ? `${cardName(card)}: ${text}` : text
}

const remarkLists = computed(() => preview.value
  ? (['problem', 'notice'] as const)
      .map(kind => ({ kind, list: preview.value![kind === 'problem' ? 'problems' : 'notices'] }))
      .filter(({ list }) => list.total > 0)
  : [])
</script>

<template>
  <UModal
    v-model:open="open"
    :title="t('inventory.import.title')"
    :description="preview ? t('inventory.import.reviewDescription', { name: fileName }) : t('inventory.import.description')"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <form
        class="space-y-4"
        @submit.prevent="submit"
      >
        <input
          ref="fileInput"
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          class="sr-only"
          tabindex="-1"
          data-testid="inventory-import-file"
          :aria-label="t('inventory.import.file')"
          @change="onFile"
        >

        <p
          role="status"
          class="sr-only"
        >
          {{ preview ? t('inventory.import.reviewDescription', { name: fileName }) : '' }}
        </p>

        <p
          v-if="errorMessage"
          role="alert"
          class="text-sm text-error"
        >
          {{ errorMessage }}
        </p>

        <div
          v-if="preview"
          class="space-y-4"
          data-testid="inventory-import-preview"
        >
          <section :aria-label="t('inventory.import.added.title')">
            <h3 class="text-sm font-semibold text-highlighted">
              {{ t('inventory.import.added.title') }}
            </h3>
            <p class="text-sm text-muted">
              {{ preview.added.total > 0
                ? t('inventory.import.added.summary', { entries: count('inventory.delete.entries', preview.added.total), copies: count('inventory.delete.copies', preview.addedCopies) })
                : t('inventory.import.added.none') }}
            </p>
            <p
              v-if="preview.newCollections.length > 0"
              tabindex="0"
              class="max-h-24 overflow-y-auto text-sm break-words text-muted"
            >
              {{ t('inventory.import.newCollections', { names: preview.newCollections.join(', ') }, preview.newCollections.length) }}
            </p>
            <ul
              v-if="preview.added.total > 0"
              tabindex="0"
              :aria-label="t('inventory.import.added.title')"
              class="mt-1 max-h-48 divide-y divide-default overflow-y-auto rounded-md border border-default text-sm"
            >
              <li
                v-for="entry in preview.added.items"
                :key="entry.line"
                class="flex items-baseline justify-between gap-3 px-3 py-1.5"
              >
                <span class="min-w-0">
                  <span class="block truncate text-highlighted">{{ cardName(entry) }}</span>
                  <span class="block truncate text-xs text-muted">{{ entryDetails(entry) }}</span>
                </span>
                <span class="shrink-0 font-semibold tabular-nums">×{{ n(entry.quantity, 'integer') }}</span>
              </li>
              <li
                v-if="preview.added.total > preview.added.items.length"
                class="px-3 py-1.5 text-muted"
              >
                {{ t('inventory.import.more', { count: n(preview.added.total - preview.added.items.length, 'integer') }) }}
              </li>
            </ul>
          </section>

          <section
            v-if="preview.different.total > 0"
            :aria-label="t('inventory.import.different.title')"
          >
            <h3 class="text-sm font-semibold text-highlighted">
              {{ t('inventory.import.different.title') }}
            </h3>
            <p class="text-sm text-muted">
              {{ count('inventory.import.different.summary', preview.different.total) }}
            </p>
            <ul
              tabindex="0"
              :aria-label="t('inventory.import.different.title')"
              class="mt-1 max-h-48 divide-y divide-default overflow-y-auto rounded-md border border-default text-sm"
            >
              <li
                v-for="entry in preview.different.items"
                :key="entry.line"
                class="px-3 py-1.5"
              >
                <span class="block truncate text-highlighted">{{ cardName(entry) }}</span>
                <span class="block truncate text-xs text-muted">{{ entryDetails(entry) }}</span>
                <span class="block text-xs text-default">{{ differenceText(entry) }}</span>
              </li>
              <li
                v-if="preview.different.total > preview.different.items.length"
                class="px-3 py-1.5 text-muted"
              >
                {{ t('inventory.import.more', { count: n(preview.different.total - preview.different.items.length, 'integer') }) }}
              </li>
            </ul>
            <UCheckbox
              v-model="updateDifferent"
              class="mt-2"
              :label="t('inventory.import.different.update')"
              :description="t('inventory.import.different.updateHint')"
            />
          </section>

          <ul
            v-if="preview.same > 0 || preview.notInFile > 0"
            class="space-y-0.5 text-sm text-muted"
          >
            <li v-if="preview.same > 0">
              {{ count('inventory.import.same', preview.same) }}
            </li>
            <li v-if="preview.notInFile > 0">
              {{ count('inventory.import.notInFile', preview.notInFile) }}
            </li>
          </ul>

          <UAlert
            v-for="{ kind, list } in remarkLists"
            :key="kind"
            :color="kind === 'problem' ? 'error' : 'warning'"
            variant="subtle"
            :icon="kind === 'problem' ? 'i-lucide-circle-x' : 'i-lucide-triangle-alert'"
            :title="count(`inventory.import.${kind}.title`, list.total)"
            :data-testid="`inventory-import-${kind}`"
          >
            <template #description>
              <ul
                tabindex="0"
                :aria-label="count(`inventory.import.${kind}.title`, list.total)"
                class="max-h-40 space-y-0.5 overflow-y-auto break-words"
              >
                <li
                  v-for="(remark, index) in list.items"
                  :key="index"
                >
                  {{ t('inventory.import.line', { line: n(remark.line, 'integer'), text: remarkText(kind, remark) }) }}
                </li>
                <li v-if="list.total > list.items.length">
                  {{ t('inventory.import.more', { count: n(list.total - list.items.length, 'integer') }) }}
                </li>
              </ul>
            </template>
          </UAlert>
        </div>

        <div class="flex flex-wrap justify-end gap-2">
          <UButton
            type="button"
            color="neutral"
            variant="ghost"
            :label="t('common.cancel')"
            @click="() => { open = false }"
          />
          <UButton
            type="button"
            icon="i-lucide-file-up"
            :color="preview ? 'neutral' : 'primary'"
            :variant="preview ? 'outline' : 'solid'"
            :loading="isChecking"
            :disabled="isImporting"
            :label="preview ? t('inventory.import.pickOther') : t('inventory.import.pick')"
            @click="() => fileInput?.click()"
          />
          <UButton
            v-if="preview"
            type="submit"
            icon="i-lucide-check"
            :loading="isImporting"
            :disabled="toWrite === 0 || isChecking"
            :label="toWrite > 0 ? count('inventory.import.submit', toWrite) : t('inventory.import.nothing')"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>
