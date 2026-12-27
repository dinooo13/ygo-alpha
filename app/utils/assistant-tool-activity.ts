// Structured data, icon and text for the tool calls in the chat thread's work
// log (`ToolPart.vue`, ADR 0014/0020).
//
// A tool call is a `tool-<name>` part of an assistant message (AI SDK
// UIMessage): its input, its state (running, done, failed) and — once done —
// its output, which holds the result exactly as the model read it, the
// current name of the deck the call refers to (#53) and, for `get_card`, the
// card's names in both languages (#132), so its chip shows the name instead
// of the id (#128) and follows the current card language. The outcome is
// derived
// from that result with the same `summarizeToolResult`
// (shared/assistant-chat.ts) whether the part is streaming right now or was
// loaded with the conversation, so both look the same. The text itself is
// built here, in the interface language.

import { isAssistantToolName, summarizeToolResult, toolCallDetail } from '~~/shared/assistant-chat'
import type { AssistantToolCallView, AssistantToolName, AssistantToolOutcome } from '~~/shared/assistant-chat'
import type { AssistantUIMessagePart } from '~~/shared/assistant-ui'
import type { CardNameFields } from '~~/shared/card-text'

/** A tool call as the work log shows it: the tool, its input, the deck's name (#53) and the card's name (#128). */
export type ToolActivityCall = Pick<AssistantToolCallView, 'name' | 'arguments' | 'deckName'> & { cardName?: string }

type Translate = (key: string, named?: Record<string, unknown>, plural?: number) => string

const DETAIL_MAX_LENGTH = 40

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** "Sucht im Katalog: Dark Magician" — the tool's label, plus the query, name, deck name (#53) or card name (#128) it works on. An unknown tool shows its name. */
export function toolCallLabel(t: Translate, call: ToolActivityCall): string {
  const label = isAssistantToolName(call.name) ? t(`assistant.tool.label.${call.name}`) : call.name
  const detail = toolCallDetail(call)
  return detail ? t('assistant.tool.withDetail', { label, detail: truncate(detail, DETAIL_MAX_LENGTH) }) : label
}

/** What a tool works on, with the icon the app's navigation uses for it. */
const TOOL_ICONS: Record<AssistantToolName, string> = {
  search_catalog: 'i-lucide-book-open',
  get_card: 'i-lucide-rectangle-vertical',
  search_inventory: 'i-lucide-archive',
  list_collections: 'i-lucide-folder',
  list_decks: 'i-lucide-layers',
  get_deck: 'i-lucide-layers',
  list_formats: 'i-lucide-scroll-text',
  validate_deck: 'i-lucide-shield-check',
  add_to_inventory: 'i-lucide-package-plus',
  create_deck: 'i-lucide-layers-plus',
  update_deck_cards: 'i-lucide-replace',
  set_deck_format: 'i-lucide-scroll-text',
}

export function toolIcon(name: string): string {
  return isAssistantToolName(name) ? TOOL_ICONS[name] : 'i-lucide-wrench'
}

/** What a tool's result count counts ("12 Karten"). */
const COUNT_NOUN: Partial<Record<string, 'cards' | 'collections' | 'decks' | 'formats'>> = {
  search_catalog: 'cards',
  search_inventory: 'cards',
  list_collections: 'collections',
  list_decks: 'decks',
  list_formats: 'formats',
}

/**
 * The text after a finished call: what it found ("12 Karten"), a pending
 * proposal, or "failed" (the raw error goes into the line's detail, see
 * ToolPart.vue); undefined when there is nothing to add. `formatCount` formats
 * the number in the interface language.
 */
export function toolOutcomeSummary(t: Translate, name: string, ok: boolean, outcome: AssistantToolOutcome, formatCount: (count: number) => string): string | undefined {
  if (!ok) {
    return t('assistant.tool.failed')
  }
  if (outcome.count !== undefined) {
    const count = t(`assistant.tool.count.${COUNT_NOUN[name] ?? 'results'}`, { count: formatCount(outcome.count) }, outcome.count)
    return outcome.truncated ? t('assistant.tool.outcome.atLeast', { count }) : count
  }
  if (outcome.pending) {
    return t('assistant.tool.outcome.pending')
  }
  return undefined
}

// --- Tool parts (AI SDK UIMessage) ------------------------------------------

/** A tool call part as the thread reads it (`tool-<name>`; legacy conversations may name tools that no longer exist). */
export interface AssistantToolPartLike {
  type: string
  state: string
  input?: unknown
  output?: unknown
  errorText?: string
}

export type AssistantActivityState = 'running' | 'ok' | 'error'

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function isToolPart(part: AssistantUIMessagePart): part is AssistantUIMessagePart & AssistantToolPartLike {
  return part.type.startsWith('tool-') && 'state' in part
}

/** A card's names from a record with a non-empty `name` (and optional `nameDe`), else null. */
function cardNames(value: unknown): CardNameFields | null {
  if (!isRecord(value) || typeof value.name !== 'string' || value.name === '') {
    return null
  }
  return { name: value.name, ...(typeof value.nameDe === 'string' ? { nameDe: value.nameDe } : {}) }
}

/**
 * The card a finished `get_card` call read: `output.card`, both names as
 * resolved when the conversation was read or the call ran (#132), else the
 * result itself (`name`, and `nameDe` only when that turn ran with German
 * card language — parts from before #132); null while it runs, when it
 * failed or when neither holds a card.
 */
function toolPartCard(part: AssistantToolPartLike): CardNameFields | null {
  if (part.type !== 'tool-get_card' || part.state !== 'output-available' || !isRecord(part.output)) {
    return null
  }
  return cardNames(part.output.card) ?? cardNames(part.output.result)
}

/**
 * The call a chip names: the tool, its input, the deck's current name from
 * the output (#53), and — for `get_card` — the card's name (`output.card`,
 * else the result; #128, #132), picked by `pickCardName` (the card language,
 * `useCardText().cardName`). Without a name the chip keeps the card's id.
 */
export function toolPartCall(part: AssistantToolPartLike, pickCardName: (card: CardNameFields) => string = card => card.name): ToolActivityCall {
  const output = isRecord(part.output) ? part.output : undefined
  const card = toolPartCard(part)
  return {
    name: part.type.slice('tool-'.length),
    arguments: isRecord(part.input) ? part.input : {},
    ...(typeof output?.deckName === 'string' ? { deckName: output.deckName } : {}),
    ...(card ? { cardName: pickCardName(card) } : {}),
  }
}

/**
 * Where a call stands and what it produced: running until its output is
 * there; failed with the model's error text (`output-error`, or a result
 * that is itself `{ error }`); else done with its result count or pending
 * proposal.
 */
export function toolPartOutcome(part: AssistantToolPartLike): { state: AssistantActivityState, outcome?: AssistantToolOutcome } {
  switch (part.state) {
    case 'input-streaming':
    case 'input-available':
      return { state: 'running' }
    case 'output-error':
      return { state: 'error', outcome: { error: part.errorText ?? '' } }
    case 'output-available': {
      const result = isRecord(part.output) ? part.output.result : undefined
      const summary = summarizeToolResult(true, result)
      return { state: summary.ok ? 'ok' : 'error', outcome: summary.outcome }
    }
    default:
      return { state: 'ok', outcome: {} }
  }
}
