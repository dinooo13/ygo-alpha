<script setup lang="ts">
import type { AssistantActionView } from '~~/shared/assistant-chat'
import { DECK_SECTIONS } from '~~/shared/deck-sections'
import type { ValidationTextSource } from '~/composables/useValidationText'
import { isFocusLost } from '~/utils/focus'

const props = defineProps<{
  action: AssistantActionView
}>()

const emit = defineEmits<{
  updated: [action: AssistantActionView]
}>()

// Everything on this card is rendered in the interface language (ADR 0014)
// from the action's kind and payload; the stored `summary` is only the
// fallback for actions whose payload lacks the fields for that.
const { t, n } = useI18n()
const apiError = useApiError()
const validationText = useValidationText()
const { formatName } = useFormatLabel()
const { cardName } = useCardText()

const ROWS_SHOWN = 5

const cardId = useId()
const card = useTemplateRef<HTMLElement>('card')
const isExpanded = ref(false)
const resolving = ref<'apply' | 'reject' | null>(null)
const errorMessage = ref('')

const statusColor = computed(() => {
  switch (props.action.status) {
    case 'applied':
      return 'success' as const
    case 'rejected':
      return 'neutral' as const
    case 'failed':
      return 'error' as const
    default:
      return 'warning' as const
  }
})

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function integer(value: number): string {
  return n(value, 'integer')
}

/** A format for display: a built-in one by id in the interface language, else its stored name; null = no format. */
function formatLabel(id: unknown, name: unknown): string | null {
  if (typeof name === 'string') {
    return formatName({ id: typeof id === 'string' ? id : null, name })
  }
  if (typeof id === 'string') {
    return id
  }
  return null
}

function rowsOf(payload: Record<string, unknown>): Array<Record<string, unknown>> {
  for (const key of ['items', 'cards', 'changes']) {
    const value = payload[key]
    if (Array.isArray(value)) {
      return value.filter(isPlainObject)
    }
  }
  return []
}

/** A stored card name in the card language (ADR 0015); `nameDe` is missing on actions stored before #34 F3c. */
function displayCardName(row: Record<string, unknown>): unknown {
  if (typeof row.name !== 'string') {
    return row.name
  }
  return cardName({ name: row.name, nameDe: typeof row.nameDe === 'string' ? row.nameDe : null })
}

const rows = computed(() => rowsOf(props.action.payload).map((row): Record<string, unknown> => ({ ...row, name: displayCardName(row) })))

/** All copies the proposal adds, as the rows' "×2" add up. */
const totalQuantity = computed(() => rows.value.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0))

/** The deck by name: stored with the proposal, else its current name (#69). Never its id. */
const deckName = computed(() => typeof props.action.payload.deckName === 'string'
  ? props.action.payload.deckName
  : props.action.display?.deckName ?? null)
const isDeckUnknown = computed(() => typeof props.action.payload.deckId === 'string' && deckName.value === null)

/**
 * What the proposal changes, in one line, from its kind and payload. The
 * fields were always stored for the deck actions (ADR 0011);
 * `add_to_inventory` items carry card names since #34 F2d. Without them the
 * stored summary says more.
 */
const title = computed(() => {
  const { kind, payload, summary } = props.action
  switch (kind) {
    case 'add_to_inventory':
      return rows.value.length > 0 && rows.value.every(row => typeof row.name === 'string')
        ? t('assistant.action.title.add_to_inventory', { count: integer(totalQuantity.value) }, totalQuantity.value)
        : summary
    case 'create_deck':
      return typeof payload.name === 'string' && Array.isArray(payload.cards)
        ? t('assistant.action.title.create_deck', { name: payload.name, count: integer(totalQuantity.value) }, totalQuantity.value)
        : summary
    case 'update_deck_cards':
      return deckName.value !== null && Array.isArray(payload.changes)
        ? t('assistant.action.title.update_deck_cards', { deck: deckName.value, count: integer(rows.value.length) }, rows.value.length)
        : summary
    case 'set_deck_format':
      return deckName.value !== null && 'formatId' in payload
        ? t('assistant.action.title.set_deck_format', {
            deck: deckName.value,
            from: formatLabel(payload.previousFormatId, payload.previousFormatName) ?? t('assistant.action.title.noFormat'),
            to: formatLabel(payload.formatId, payload.formatName) ?? t('assistant.action.title.noFormat'),
          })
        : summary
    default:
      return summary
  }
})

// --- The change list ---
//
// Only what the write tools produce (server/utils/assistant-tools.ts) is ever
// shown. `add_to_inventory` rows show their printing by the display-only
// `printing` label (ADR 0034: "LC01-EN004 (QCScR)"), never the bare
// `setCode`/`rarity`; actions stored before ADR 0017 may still carry
// `printingId`/`language`/`condition`/`edition`, which are not shown.

interface ChangeRow {
  name: string
  details: string
  amount: string
}

/** Some rows go to a collection and others don't: then the latter say so. */
const hasMixedCollections = computed(() => rows.value.some(row => typeof row.collectionId === 'string') && rows.value.some(row => row.collectionId === null))

function rowDetails(row: Record<string, unknown>): string {
  const details: string[] = []
  if (typeof row.printing === 'string') {
    details.push(row.printing)
  }
  if (typeof row.section === 'string') {
    details.push((DECK_SECTIONS as readonly string[]).includes(row.section) ? t(`decks.sectionShort.${row.section}`) : row.section)
  }
  // A collection by its current name (#69), never its id; unknown when it is
  // gone or the server couldn't resolve it.
  if (typeof row.collectionId === 'string') {
    details.push(props.action.display?.collectionNames?.[row.collectionId] ?? t('assistant.action.unknownCollection'))
  }
  else if (row.collectionId === null && hasMixedCollections.value) {
    details.push(t('inventory.noCollection'))
  }
  return details.join(' · ')
}

function rowAmount(row: Record<string, unknown>): string {
  if (typeof row.quantity !== 'number') {
    return ''
  }
  if (props.action.kind !== 'update_deck_cards') {
    return `×${integer(row.quantity)}`
  }
  // The card's new amount in the deck, not a difference.
  return row.quantity === 0
    ? t('assistant.action.removeCard')
    : t('assistant.action.newAmount', { quantity: integer(row.quantity) })
}

const changes = computed<ChangeRow[]>(() => rows.value.map(row => ({
  // Older actions carry no names (ADR 0011; inventory rows: #34 F2d).
  name: typeof row.name === 'string' ? row.name : t('assistant.action.cardById', { id: String(row.catalogCardId) }),
  details: rowDetails(row),
  amount: rowAmount(row),
})))
const shownChanges = computed(() => isExpanded.value ? changes.value : changes.value.slice(0, ROWS_SHOWN))

// --- Proposal preview (create_deck / update_deck_cards / set_deck_format, ADR 0011) ---

interface DeckPreview {
  /** The format the deck was checked in; null = none. */
  format: string | null
  counts: { main: number, extra: number, side: number }
  /** `issueDetails` when stored (code + params, #34 F2d), else the stored `issues` text. */
  validation: { legal: boolean, issues: Array<ValidationTextSource | string> } | null
  missing: Array<{ catalogCardId: number, name: string, needed: number, owned: number }>
  /** The format-independent deck warnings (`warningDetails`, #148); none on previews stored before. */
  warnings: ValidationTextSource[]
  /** Computed with the other pending proposals of this answer for the same deck applied (a package, ADR 0026). */
  combined: boolean
}

const PREVIEW_ISSUES_SHOWN = 5

function isIssueDetail(value: unknown): value is ValidationTextSource {
  return isPlainObject(value) && typeof value.code === 'string' && typeof value.message === 'string'
}

/** `payload.preview`, if the action carries a well-formed one (older actions don't). */
const preview = computed<DeckPreview | null>(() => {
  const raw = props.action.payload.preview
  if (!isPlainObject(raw) || !isPlainObject(raw.counts) || !Array.isArray(raw.missing)) {
    return null
  }
  const counts = raw.counts as Record<string, unknown>
  const validation = isPlainObject(raw.validation) ? raw.validation : null
  const issueDetails = validation && Array.isArray(validation.issueDetails) ? validation.issueDetails.filter(isIssueDetail) : null
  const issueTexts = validation && Array.isArray(validation.issues)
    ? validation.issues.filter((issue): issue is string => typeof issue === 'string')
    : []
  return {
    format: formatLabel(raw.formatId, raw.formatName),
    counts: { main: Number(counts.main) || 0, extra: Number(counts.extra) || 0, side: Number(counts.side) || 0 },
    validation: validation
      ? { legal: validation.legal === true, issues: issueDetails ?? issueTexts }
      : null,
    missing: raw.missing.filter(isPlainObject).map(card => ({
      catalogCardId: Number(card.catalogCardId),
      name: String(displayCardName(card) ?? ''),
      needed: Number(card.needed) || 0,
      owned: Number(card.owned) || 0,
    })),
    warnings: Array.isArray(raw.warningDetails) ? raw.warningDetails.filter(isIssueDetail) : [],
    combined: raw.combined === true,
  }
})

const previewIssues = computed(() => (preview.value?.validation?.issues ?? []).slice(0, PREVIEW_ISSUES_SHOWN).map(issue => validationText(issue)))

// Like the deck editor: a format's validation replaces the "usual size and
// copies" hints; a retired card (ADR 0019) is not a format question, so its
// warning always shows.
const previewWarnings = computed(() => {
  const current = preview.value
  if (!current) {
    return []
  }
  const shown = current.validation ? current.warnings.filter(warning => warning.code === 'card_retired') : current.warnings
  return shown.map(warning => validationText(warning))
})
const hiddenIssueCount = computed(() => Math.max(0, (preview.value?.validation?.issues.length ?? 0) - PREVIEW_ISSUES_SHOWN))

/** The deck's format, where the title doesn't say it already, and its card counts. */
const deckFacts = computed(() => {
  const { kind, payload } = props.action
  const facts: string[] = []
  const format = kind === 'create_deck'
    ? formatLabel(payload.formatId, payload.formatName)
    : kind === 'update_deck_cards' ? preview.value?.format ?? null : null
  if (format !== null) {
    facts.push(format)
  }
  if (preview.value) {
    const { main, extra, side } = preview.value.counts
    facts.push(t('assistant.action.preview.counts', { main: integer(main), extra: integer(extra), side: integer(side) }))
  }
  return facts.join(' · ')
})

const legalityBadge = computed(() => {
  const validation = preview.value?.validation
  if (!validation) {
    return { color: 'neutral' as const, label: t('assistant.action.preview.noFormat') }
  }
  if (validation.legal) {
    return { color: 'success' as const, label: t('assistant.action.preview.legal') }
  }
  const count = validation.issues.length
  return { color: 'error' as const, label: t('assistant.action.preview.notLegal', { count: integer(count) }, count) }
})

// An applied deck proposal stores the (new or updated) deck's detail as its
// result — link to it.
const openDeckId = computed(() => {
  const { kind, status, result } = props.action
  return kind !== 'add_to_inventory' && status === 'applied' && isPlainObject(result) && typeof result.id === 'string'
    ? result.id
    : null
})

/** apply/reject: the action, plus the other proposals of its package with their recomputed previews (ADR 0026). */
interface ResolveResponse {
  action: AssistantActionView
  related?: AssistantActionView[]
}

function emitResolved(response: ResolveResponse) {
  emit('updated', response.action)
  for (const view of response.related ?? []) {
    emit('updated', view)
  }
}

/**
 * The buttons are disabled while one of them works and gone once the proposal
 * is resolved. Then the card itself takes the focus, which also reads its new
 * status; after an error the button gets it back.
 */
async function resolve(decision: 'apply' | 'reject', event: MouseEvent) {
  if (resolving.value !== null) {
    return
  }
  const button = event.currentTarget as HTMLElement | null
  let focusTarget = card.value
  resolving.value = decision
  errorMessage.value = ''
  try {
    const response = await $fetch<ResolveResponse>(
      `/api/assistant/chat/actions/${props.action.id}/${decision}`,
      { method: 'POST' },
    )
    emitResolved(response)
  }
  catch (error) {
    errorMessage.value = apiError(error, `assistant.action.errors.${decision}`)
    focusTarget = button
  }
  finally {
    resolving.value = null
  }
  await nextTick()
  if (isFocusLost()) {
    focusTarget?.focus({ preventScroll: true })
  }
}
</script>

<template>
  <!-- The composer's surface (#203): same colour, ring, radius and padding.
       The parts are full-width sections with a hairline between them. -->
  <div
    ref="card"
    role="group"
    tabindex="-1"
    :aria-labelledby="`${cardId}-title ${cardId}-status`"
    class="divide-y divide-default rounded-xl bg-default text-sm leading-6 shadow-panel ring ring-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    data-testid="assistant-action"
    :data-status="action.status"
  >
    <div class="px-4 py-3">
      <div class="flex items-start justify-between gap-3">
        <p
          :id="`${cardId}-title`"
          class="min-w-0 font-medium wrap-break-word text-highlighted"
          data-testid="action-title"
        >
          {{ title }}
        </p>
        <span class="flex h-6 shrink-0 items-center">
          <UBadge
            :id="`${cardId}-status`"
            :color="statusColor"
            variant="subtle"
            size="sm"
            :label="t(`assistant.action.status.${action.status}`)"
            data-testid="action-status"
          />
        </span>
      </div>
      <p
        v-if="isDeckUnknown"
        class="text-muted"
      >
        {{ t('assistant.action.unknownDeck') }}
      </p>
      <p
        v-if="action.status === 'failed'"
        class="text-muted"
        data-testid="action-outdated"
      >
        {{ t('assistant.action.outdated') }}
      </p>
    </div>

    <div v-if="changes.length > 0">
      <ul
        :id="`${cardId}-changes`"
        class="divide-y divide-default"
        data-testid="action-changes"
      >
        <li
          v-for="(change, index) in shownChanges"
          :key="index"
          class="flex items-baseline justify-between gap-4 px-4 py-1.5"
        >
          <span class="min-w-0 wrap-break-word text-default">
            {{ change.name }}
            <span
              v-if="change.details"
              class="ms-1 text-xs text-muted"
            >{{ change.details }}</span>
          </span>
          <span class="shrink-0 text-default tabular-nums">{{ change.amount }}</span>
        </li>
      </ul>
      <button
        v-if="changes.length > ROWS_SHOWN"
        type="button"
        class="tap-area flex w-full items-center gap-1 border-t border-default px-4 py-1.5 text-start text-muted hover:text-default focus-visible:-outline-offset-2"
        :aria-expanded="isExpanded"
        :aria-controls="`${cardId}-changes`"
        @click="isExpanded = !isExpanded"
      >
        {{ isExpanded ? t('assistant.action.showLess') : t('assistant.action.showAll', { count: integer(changes.length) }) }}
        <UIcon
          name="i-lucide-chevron-down"
          class="size-3.5 shrink-0 motion-safe:transition-transform"
          :class="{ 'rotate-180': isExpanded }"
        />
      </button>
    </div>

    <p
      v-if="!preview && deckFacts"
      class="px-4 py-3 text-muted"
    >
      {{ deckFacts }}
    </p>
    <div
      v-else-if="preview"
      class="space-y-2 px-4 py-3"
      data-testid="action-preview"
    >
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <UBadge
          :color="legalityBadge.color"
          variant="subtle"
          size="sm"
          :label="legalityBadge.label"
        />
        <span class="text-default">{{ deckFacts }}</span>
      </div>

      <!-- An icon per line says how serious it is; the text stays calm. -->
      <ul v-if="previewIssues.length > 0">
        <li
          v-for="(issue, index) in previewIssues"
          :key="index"
          class="flex items-start gap-2 text-default"
        >
          <span class="flex h-6 shrink-0 items-center">
            <UIcon
              name="i-lucide-circle-x"
              class="size-3.5 text-error"
            />
          </span>
          <span class="min-w-0 wrap-break-word">{{ issue }}</span>
        </li>
        <li
          v-if="hiddenIssueCount > 0"
          class="ms-5.5 text-muted"
        >
          {{ t('assistant.action.preview.moreIssues', { count: integer(hiddenIssueCount) }, hiddenIssueCount) }}
        </li>
      </ul>

      <div
        v-if="previewWarnings.length > 0"
        data-testid="action-preview-warnings"
      >
        <p class="text-muted">
          {{ t('decks.warningsTitle') }}
        </p>
        <ul>
          <li
            v-for="(warning, index) in previewWarnings"
            :key="index"
            class="flex items-start gap-2 text-default"
          >
            <span class="flex h-6 shrink-0 items-center">
              <UIcon
                name="i-lucide-triangle-alert"
                class="size-3.5 text-warning"
              />
            </span>
            <span class="min-w-0 wrap-break-word">{{ warning }}</span>
          </li>
        </ul>
      </div>

      <div v-if="preview.missing.length > 0">
        <p class="text-muted">
          {{ t('assistant.action.preview.missingTitle') }}
        </p>
        <ul>
          <li
            v-for="missing in preview.missing"
            :key="missing.catalogCardId"
            class="flex items-start gap-2 text-default"
          >
            <span class="flex h-6 shrink-0 items-center">
              <UIcon
                name="i-lucide-triangle-alert"
                class="size-3.5 text-warning"
              />
            </span>
            <span class="min-w-0 wrap-break-word">{{ t('assistant.action.preview.missingCard', { name: missing.name, needed: integer(missing.needed), owned: integer(missing.owned) }) }}</span>
          </li>
        </ul>
      </div>

      <p class="text-xs text-muted">
        {{ t('assistant.action.preview.snapshot') }}<template v-if="preview.combined">
          {{ ' · ' }}<span data-testid="action-preview-combined">{{ t('assistant.action.preview.combined') }}</span>
        </template>
      </p>
    </div>

    <div
      v-if="action.status === 'pending' || openDeckId || errorMessage"
      class="flex flex-wrap items-center justify-end gap-2 p-3"
    >
      <p
        v-if="errorMessage"
        role="alert"
        class="me-auto px-1 text-error max-sm:basis-full"
      >
        {{ errorMessage }}
      </p>
      <template v-if="action.status === 'pending'">
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('assistant.action.reject')"
          :loading="resolving === 'reject'"
          :disabled="resolving !== null"
          class="tap-target"
          @click="(event: MouseEvent) => resolve('reject', event)"
        />
        <UButton
          icon="i-lucide-check"
          :label="t('assistant.action.apply')"
          :loading="resolving === 'apply'"
          :disabled="resolving !== null"
          class="tap-target"
          @click="(event: MouseEvent) => resolve('apply', event)"
        />
      </template>
      <UButton
        v-else-if="openDeckId"
        :to="`/decks/${openDeckId}`"
        color="neutral"
        variant="outline"
        icon="i-lucide-layers"
        :label="t('assistant.action.openDeck')"
        class="tap-target"
      />
    </div>
  </div>
</template>
