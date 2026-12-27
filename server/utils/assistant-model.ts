// The chat assistant's model on the AI SDK (docs/adr/0020-assistant-on-the-ai-sdk.md):
// the app-level configuration (provider auto-detection, OPENAI_API_KEY
// fallback, defaults, vision model — ADR 0009/0010), the language model the
// turn engine (server/utils/assistant-turn.ts) streams from, the title model
// that names a conversation (#129, server/utils/assistant-title.ts), the
// deterministic fakes used by tests and E2E, and the mapping of SDK errors to
// our error codes (ADR 0014).
//
// The real model is `@ai-sdk/openai-compatible` against any Chat Completions
// endpoint (OpenAI, OpenRouter, Ollama, LM Studio, OpenCode Go/Zen, ...).
// OpenCode Go rejects requests without `x-opencode-session`; the turn sends
// it per call (the conversation id). `User-Agent` identifies the app.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { AISDKError, APICallError, InvalidToolInputError, NoSuchToolError, RetryError, simulateReadableStream } from 'ai'
import type { LanguageModel, streamText } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import type { AssistantStatus } from '../../shared/assistant-chat'
import { TITLE_LANGUAGE_INSTRUCTION, TITLE_PROMPT_DELIMITERS, TOOL_TEXT } from './assistant-prompts'

// --- Configuration resolution -------------------------------------------------

export interface DeckAssistantRuntimeConfig {
  provider: string
  baseUrl: string
  apiKey: string
  model: string
  reasoningEffort: string
  /** NUXT_ASSISTANT_VISION_MODEL — used for chat turns with images; '' = use `model`. */
  visionModel: string
  /** NUXT_ASSISTANT_TITLE_MODEL — names a conversation after its first exchange (#129); '' = `DEFAULT_TITLE_MODEL`, 'off' = never. */
  titleModel?: string
}

export type AssistantProvider = 'openai' | 'fake' | null

export const DEFAULT_BASE_URL = 'https://api.openai.com/v1'
export const DEFAULT_MODEL = 'deepseek-v4.1-flash'
export const FAKE_MODEL_ID = 'fake'
/** The title model when none is configured (#129): OpenCode Go's fast model. */
export const DEFAULT_TITLE_MODEL = 'glm-5.3-flash'

function normalizeBaseUrl(value: string | undefined): string {
  return (value ?? '').trim().replace(/\/+$/, '')
}

export function resolveBaseUrl(config: DeckAssistantRuntimeConfig): string {
  const trimmed = normalizeBaseUrl(config.baseUrl)
  return trimmed !== '' ? trimmed : DEFAULT_BASE_URL
}

/** Whether the caller pointed the assistant at something other than the default OpenAI endpoint. */
function hasCustomBaseUrl(config: DeckAssistantRuntimeConfig): boolean {
  const trimmed = normalizeBaseUrl(config.baseUrl)
  return trimmed !== '' && trimmed !== DEFAULT_BASE_URL
}

export function resolveApiKey(config: DeckAssistantRuntimeConfig): string {
  const trimmed = (config.apiKey ?? '').trim()
  if (trimmed !== '') {
    return trimmed
  }
  return (process.env.OPENAI_API_KEY ?? '').trim()
}

export function resolveReasoningEffort(config: DeckAssistantRuntimeConfig): string | undefined {
  const trimmed = (config.reasoningEffort ?? '').trim()
  return trimmed !== '' ? trimmed : undefined
}

export function resolveModelId(config: DeckAssistantRuntimeConfig): string {
  const trimmed = (config.model ?? '').trim()
  return trimmed !== '' ? trimmed : DEFAULT_MODEL
}

/**
 * The model that names conversations (#129): `titleModel` as configured,
 * `DEFAULT_TITLE_MODEL` when empty (a copied `.env.example` sets it to ''),
 * null when switched off (`off`, any case).
 */
export function resolveTitleModelId(config: Pick<DeckAssistantRuntimeConfig, 'titleModel'>): string | null {
  const trimmed = (config.titleModel ?? '').trim()
  if (trimmed === '') {
    return DEFAULT_TITLE_MODEL
  }
  return trimmed.toLowerCase() === 'off' ? null : trimmed
}

/** '' when unset (chat turns with images then use `model` as-is). */
export function resolveVisionModel(config: DeckAssistantRuntimeConfig): string {
  return (config.visionModel ?? '').trim()
}

export function resolveProvider(config: DeckAssistantRuntimeConfig): AssistantProvider {
  const raw = (config.provider ?? '').trim().toLowerCase()
  if (raw === 'fake') {
    return 'fake'
  }
  if (raw === 'openai') {
    return 'openai'
  }
  if (raw === '') {
    // Auto: an API key (config or OPENAI_API_KEY) implies a real endpoint is
    // wanted; so does a base URL explicitly changed away from the default,
    // for keyless local servers (Ollama, LM Studio) that never carry a key.
    const hasKey = resolveApiKey(config) !== ''
    if (hasKey || hasCustomBaseUrl(config)) {
      return 'openai'
    }
  }
  return null
}

export function useAssistantRuntimeConfig(): DeckAssistantRuntimeConfig {
  return useRuntimeConfig().assistant as DeckAssistantRuntimeConfig
}

export function getAssistantStatus(): AssistantStatus {
  const config = useAssistantRuntimeConfig()
  const provider = resolveProvider(config)

  if (provider === 'fake') {
    return { enabled: true, provider: 'fake', model: FAKE_MODEL_ID, baseUrl: null, chat: true, vision: true, visionModel: null }
  }
  if (provider === 'openai') {
    const baseUrl = resolveBaseUrl(config)
    let host = baseUrl
    try {
      host = new URL(baseUrl).host
    }
    catch {
      // Keep the raw (already-validated-enough-to-configure) string if it
      // somehow isn't a parseable URL — still never a secret.
    }
    const visionModel = resolveVisionModel(config)
    return {
      enabled: true,
      provider: 'openai',
      model: resolveModelId(config),
      baseUrl: host,
      chat: true,
      // Every provider reachable here (a real OpenAI-compatible endpoint, or
      // the fake) is treated as vision-capable — see ADR 0010.
      vision: true,
      visionModel: visionModel !== '' ? visionModel : null,
    }
  }
  return { enabled: false, provider: null, model: null, baseUrl: null, chat: false, vision: false, visionModel: null }
}

// --- Request identity (User-Agent) --------------------------------------------

function resolvePackageVersion(): string {
  if (process.env.npm_package_version) {
    return process.env.npm_package_version
  }
  try {
    const pkgPath = fileURLToPath(new URL('../../package.json', import.meta.url))
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string }
    return pkg.version ?? '0.0.0'
  }
  catch {
    return '0.0.0'
  }
}

export const ASSISTANT_USER_AGENT = `ygo-alpha/${resolvePackageVersion()}`

// --- The language model --------------------------------------------------------

type ProviderOptions = NonNullable<Parameters<typeof streamText>[0]['providerOptions']>

/** The provider name under which `providerOptions` are read (`createOpenAICompatible({ name })`). */
export const ASSISTANT_PROVIDER_NAME = 'assistant'

export interface AssistantLanguageModel {
  /** The configured model id (`fake` for the fake). */
  readonly id: string
  /** The model for one turn: the vision model for a turn with images, when one is configured. */
  modelFor: (hasImages: boolean) => LanguageModel
  /** The id of `modelFor(hasImages)` — stored with the answer (`metadata.model`). Defaults to `id`. */
  modelIdFor?: (hasImages: boolean) => string
  /** Per-call provider options (`reasoning_effort`), when configured. */
  readonly providerOptions?: ProviderOptions
}

export interface CreateOpenAiCompatibleLanguageModelOptions {
  baseUrl: string
  apiKey?: string
  model: string
  /** Sent as `reasoning_effort` when set; some gateways (e.g. OpenCode Go) require it for certain models. */
  reasoningEffort?: string
  /** Used instead of `model` for a turn that contains an image, when set. */
  visionModel?: string
  /** Injectable for tests. */
  fetch?: typeof fetch
}

export function createOpenAiCompatibleLanguageModel(options: CreateOpenAiCompatibleLanguageModelOptions): AssistantLanguageModel {
  const apiKey = (options.apiKey ?? '').trim()
  const reasoningEffort = (options.reasoningEffort ?? '').trim()
  const visionModel = (options.visionModel ?? '').trim()
  const provider = createOpenAICompatible({
    name: ASSISTANT_PROVIDER_NAME,
    baseURL: options.baseUrl.replace(/\/+$/, ''),
    // Keyless local servers (Ollama, LM Studio): no Authorization header at all.
    ...(apiKey !== '' ? { apiKey } : {}),
    headers: { 'user-agent': ASSISTANT_USER_AGENT },
    // Without it a stream reports no tokens at all, and the budget (#203) would count nothing.
    includeUsage: true,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  })

  const modelIdFor = (hasImages: boolean) => hasImages && visionModel !== '' ? visionModel : options.model
  return {
    id: options.model,
    modelFor: hasImages => provider.chatModel(modelIdFor(hasImages)),
    modelIdFor,
    ...(reasoningEffort !== '' ? { providerOptions: { [ASSISTANT_PROVIDER_NAME]: { reasoningEffort } } } : {}),
  }
}

/** The configured model; null when the assistant isn't configured (503 `assistant_not_configured`). */
export function useAssistantLanguageModel(): AssistantLanguageModel | null {
  const config = useAssistantRuntimeConfig()
  const provider = resolveProvider(config)

  if (provider === 'fake') {
    return createFakeLanguageModel()
  }
  if (provider === 'openai') {
    return createOpenAiCompatibleLanguageModel({
      baseUrl: resolveBaseUrl(config),
      apiKey: resolveApiKey(config),
      model: resolveModelId(config),
      reasoningEffort: resolveReasoningEffort(config),
      visionModel: resolveVisionModel(config) || undefined,
    })
  }
  return null
}

/** The model that names a conversation (#129) and the provider options its calls carry. */
export interface AssistantTitleModel {
  id: string
  model: LanguageModel
  providerOptions?: ProviderOptions
}

/**
 * The title model (#129) on the configured provider — the fake title model
 * for the fake; null when the assistant isn't configured or titles are off.
 * It reuses the chat's endpoint, key and `reasoning_effort`.
 */
export function useAssistantTitleModel(): AssistantTitleModel | null {
  const config = useAssistantRuntimeConfig()
  const provider = resolveProvider(config)
  const id = resolveTitleModelId(config)
  if (!provider || !id) {
    return null
  }
  if (provider === 'fake') {
    return { id: FAKE_MODEL_ID, model: createFakeTitleModel() }
  }
  const model = createOpenAiCompatibleLanguageModel({
    baseUrl: resolveBaseUrl(config),
    apiKey: resolveApiKey(config),
    model: id,
    reasoningEffort: resolveReasoningEffort(config),
  })
  return { id, model: model.modelFor(false), ...(model.providerOptions ? { providerOptions: model.providerOptions } : {}) }
}

// --- Errors ---------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** The error itself, or the last attempt's error of a retried call. */
function unwrapRetryError(error: unknown): unknown {
  return RetryError.isInstance(error) ? error.lastError : error
}

/**
 * Wording of a provider that rejects the model for the account's
 * setup rather than failing (#124) — e.g. OpenCode Go's HTTP 400 "Upstream
 * request failed: This Go model requires Global regions. Select Global in
 * your workspace's Privacy settings to use it." Kept narrow on purpose: a
 * plain 400/500 stays `assistant_unreachable`.
 */
const PROVIDER_SETUP_ERROR_PATTERN = /\bregions?\b|privacy settings|\bworkspace\b|model\b[^.]{0,60}\b(?:not found|does not exist|not available|unavailable|not supported|not enabled)|no access to (?:this )?model/i

/** Whether the provider refused the model because of the account's setup (#124): a 404, or setup wording in its message or response body. */
export function isProviderSetupError(cause: APICallError): boolean {
  return cause.statusCode === 404
    || PROVIDER_SETUP_ERROR_PATTERN.test(cause.message)
    || (typeof cause.responseBody === 'string' && PROVIDER_SETUP_ERROR_PATTERN.test(cause.responseBody))
}

/**
 * The error code (ADR 0014, `errors.api.<code>`) the UI shows for an error
 * that ended a turn: the provider's HTTP status (401/403 → misconfigured,
 * 429 → busy), a provider setup problem with the model (404, or setup
 * wording such as "requires Global regions" → model unavailable, #124),
 * any other provider error, a network failure or step timeout
 * (unreachable), an h3 error's `data.code`, else `unexpected`.
 */
export function assistantErrorCode(error: unknown): string {
  const cause = unwrapRetryError(error)
  if (APICallError.isInstance(cause)) {
    const status = cause.statusCode
    if (status === 401 || status === 403) {
      return 'assistant_misconfigured'
    }
    if (status === 429) {
      return 'assistant_busy'
    }
    if (isProviderSetupError(cause)) {
      return 'assistant_model_unavailable'
    }
    return 'assistant_unreachable'
  }
  if (isRecord(cause) && isRecord(cause.data) && typeof cause.data.code === 'string' && cause.data.code !== '') {
    return cause.data.code
  }
  if (cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')) {
    return 'assistant_unreachable'
  }
  // Any other SDK error (an unparseable or truncated provider stream, a
  // missing finish reason, ...) means the provider didn't deliver.
  if (AISDKError.isInstance(cause)) {
    return 'assistant_unreachable'
  }
  return 'unexpected'
}

/** Characters of the provider's own message the UI may show (#124). */
export const PROVIDER_ERROR_HINT_MAX = 300

/** The provider's own message of a failed call (whitespace collapsed, at most `PROVIDER_ERROR_HINT_MAX` characters), or null when the error isn't the provider's. */
export function providerErrorHint(error: unknown): string | null {
  const cause = unwrapRetryError(error)
  if (!APICallError.isInstance(cause)) {
    return null
  }
  const message = cause.message.replace(/\s+/g, ' ').trim()
  if (message === '') {
    return null
  }
  return message.length > PROVIDER_ERROR_HINT_MAX ? `${message.slice(0, PROVIDER_ERROR_HINT_MAX - 1)}…` : message
}

/**
 * The text of the stream's `error` chunk for an error that ended a turn: its
 * code (`assistantErrorCode`), or — for `assistant_model_unavailable` — the
 * JSON body `{ data: { code, params: { hint } } }` with the provider's own
 * message, so the user learns what to change at the provider (#124). The UI
 * reads either shape (app/utils/assistant-chat-error.ts).
 */
export function assistantErrorText(error: unknown): string {
  const code = assistantErrorCode(error)
  const hint = code === 'assistant_model_unavailable' ? providerErrorHint(error) : null
  return hint ? JSON.stringify({ data: { code, params: { hint } } }) : code
}

/**
 * A tool call that failed; thrown from a tool's `execute` (and returned by
 * its input validation) with the technical English message the model reads.
 * The AI SDK hands a failed call's error to the model as JSON, so `toJSON`
 * makes that `{ "error": "<message>" }` — the same shape as the stored tool
 * results of legacy conversations — instead of an empty `{}`.
 */
export class AssistantToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AssistantToolError'
  }

  toJSON(): { error: string } {
    return { error: this.message }
  }
}

const TOOL_ERROR_PREFIX = 'AssistantToolError: '
const SDK_TOOL_ERROR_PATTERN = /^AI_(?:InvalidToolInputError|NoSuchToolError)\b/

/**
 * Whether an error belongs to one tool call (the model reads it and the turn
 * goes on) rather than to the turn. The SDK records an invalid or unknown
 * tool call's error as the error's string (`AI_InvalidToolInputError: …`).
 */
export function isToolCallError(error: unknown): boolean {
  return error instanceof AssistantToolError
    || InvalidToolInputError.isInstance(error)
    || NoSuchToolError.isInstance(error)
    || (typeof error === 'string' && (SDK_TOOL_ERROR_PATTERN.test(error) || error.startsWith(TOOL_ERROR_PREFIX)))
}

/** `toolErrorTextFromJson` for an error the SDK recorded as a string: our message where it is nested in it, else a generic text per SDK error kind. */
function toolErrorTextFromString(error: string): string {
  const index = error.lastIndexOf(TOOL_ERROR_PREFIX)
  if (index >= 0) {
    return error.slice(index + TOOL_ERROR_PREFIX.length).trim()
  }
  if (error.startsWith('AI_InvalidToolInputError')) {
    return TOOL_TEXT.invalidArguments
  }
  const unknownTool = error.match(/^AI_NoSuchToolError\b.*?tool '([^']+)'/)
  if (unknownTool) {
    return TOOL_TEXT.unknownTool(unknownTool[1]!)
  }
  return TOOL_TEXT.unexpectedError
}

/** The first `error` string in a (JSON-serialized) tool error, depth first through `cause`. */
function findErrorText(value: unknown, depth = 0): string | null {
  if (!isRecord(value) || depth > 5) {
    return null
  }
  if (typeof value.error === 'string' && value.error !== '') {
    return value.error
  }
  return findErrorText(value.cause, depth + 1)
}

/**
 * The English text of a failed tool call, from the error as the AI SDK
 * serializes it for the model (`JSON.stringify`): our own message where
 * there is one (`AssistantToolError`, also as the cause of an invalid-input
 * error), else a generic text per SDK error kind.
 */
export function toolErrorTextFromJson(value: unknown): string {
  const text = findErrorText(value)
  if (text !== null) {
    return text
  }
  if (isRecord(value)) {
    if (value.name === 'AI_InvalidToolInputError') {
      return TOOL_TEXT.invalidArguments
    }
    if (value.name === 'AI_NoSuchToolError' && typeof value.toolName === 'string') {
      return TOOL_TEXT.unknownTool(value.toolName)
    }
  }
  return TOOL_TEXT.unexpectedError
}

/** The English text of a failed tool call, for the error as thrown or as the SDK recorded it — the same text in the stream, the stored part and the model's view. */
export function toolErrorText(error: unknown): string {
  if (typeof error === 'string') {
    return toolErrorTextFromString(error)
  }
  let json: unknown
  try {
    json = JSON.parse(JSON.stringify(error) ?? 'null')
  }
  catch {
    json = null
  }
  return toolErrorTextFromJson(json)
}

/**
 * `onError` of the UI message stream: a failed tool call's part gets its
 * English error text (`errorText`, shown in the chip's detail), a turn-ending
 * error chunk gets the error code the UI translates (`assistantErrorText`).
 */
export function assistantStreamErrorText(error: unknown): string {
  return isToolCallError(error) ? toolErrorText(error) : assistantErrorText(error)
}

// --- Fake model (deterministic, no network) -------------------------------------
//
// Drives a small, fixed script off the *last* user message's text/image, and
// whether a tool has already run earlier in the same turn (a 'tool' message
// after that last user message) — see the "Fake model" decision in
// docs/adr/0010-chat-assistant-with-tools.md, ported to the AI SDK's
// language model interface (ADR 0020). `NUXT_ASSISTANT_PROVIDER=fake`.
// An add request answers with its text before the add_to_inventory call, in
// the same step: the proposal ends the turn (ADR 0026), so a tool result
// after an add request only ever follows a failed call.

type FakeCallOptions = Parameters<MockLanguageModelV4['doStream']>[0]
type FakePromptMessage = FakeCallOptions['prompt'][number]
type FakeStreamPart = Awaited<ReturnType<MockLanguageModelV4['doStream']>>['stream'] extends ReadableStream<infer PART> ? PART : never

interface FakeToolCall { toolName: string, input: Record<string, unknown> | string }
interface FakeTurn {
  text: string
  toolCalls: FakeToolCall[]
  /** Streams everything in small pieces with this pause between them, so a running turn can be seen and stopped. */
  chunkDelayMs?: number
  /** Streamed as the model's reasoning before the text (#128). */
  reasoning?: string
  /** The output tokens the answer reports; default `FAKE_OUTPUT_TOKENS`. */
  outputTokens?: number
}

let fakeToolCallCounter = 0

function nextFakeToolCallId(): string {
  fakeToolCallCounter += 1
  return `fake-call-${fakeToolCallCounter}`
}

/** The system prompt of a call (`instructions`), as the model receives it. */
function fakeSystemText(prompt: FakePromptMessage[]): string {
  return prompt.flatMap(message => message.role === 'system' ? [message.content] : []).join('\n\n')
}

function fakeUserText(message: FakePromptMessage | undefined): string {
  if (message?.role !== 'user') {
    return ''
  }
  return message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join(' ')
}

function fakeHasImage(message: FakePromptMessage | undefined): boolean {
  return message?.role === 'user' && message.content.some(part => part.type === 'file')
}

function findLastIndexByRole(prompt: FakePromptMessage[], role: FakePromptMessage['role']): number {
  for (let i = prompt.length - 1; i >= 0; i--) {
    if (prompt[i]!.role === role) {
      return i
    }
  }
  return -1
}

/** The value of a tool result the model reads (`json`, or `text` that parses as JSON). */
function fakeToolResultValue(message: FakePromptMessage | undefined): unknown {
  if (message?.role !== 'tool') {
    return undefined
  }
  const part = [...message.content].reverse().find(candidate => candidate.type === 'tool-result')
  if (!part || part.type !== 'tool-result') {
    return undefined
  }
  const output = part.output
  if (output.type === 'json' || output.type === 'error-json') {
    return output.value
  }
  if (output.type === 'text' || output.type === 'error-text') {
    try {
      return JSON.parse(output.value)
    }
    catch {
      return output.value
    }
  }
  return undefined
}

/**
 * The result array of a tool outcome, whether it's the bare array a few
 * tools still return, or the `{ items, truncated, total? }` envelope the
 * capped read tools use (assistant-tools.ts `capResult`) — `null` if
 * `parsed` is neither.
 */
function fakeResultItems(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) {
    return parsed
  }
  if (isRecord(parsed) && Array.isArray(parsed.items)) {
    return parsed.items
  }
  return null
}

// Matches "such"/"suche"/"suchen"/"finde" as whole words only — `lower.includes('such')`
// used to also fire on "versuche", "untersuche" or "Suchtkarte".
const FAKE_SEARCH_INTENT_PATTERN = /\bsuch(?:e|en)?\b|\bfinde\b/i

/** Extracts the search term after "suche/such/finde [nach] <term>" — falls back to the last word(s) rather than the whole sentence when the keyword itself can't be isolated. */
function fakeExtractSearchQuery(text: string): string {
  const match = text.match(/\b(?:such(?:e|en)?|finde)\b\s*(?:nach\s+)?(.+)$/i)
  const query = match?.[1]?.trim()
  if (query && query !== '') {
    return query
  }
  const words = text.trim().split(/\s+/).filter(Boolean)
  return words.slice(-3).join(' ')
}

function fakeExtractQuantity(text: string): number {
  const match = text.match(/\d+/)
  return match ? Math.max(1, Number(match[0])) : 1
}

/** The first card-like object (`{ id, name, ... }`) in the most recent tool result, if any. */
function fakeFindLastSearchResultCard(prompt: FakePromptMessage[]): { id: number, name: string } | null {
  for (let i = prompt.length - 1; i >= 0; i--) {
    const items = fakeResultItems(fakeToolResultValue(prompt[i]))
    const first = items?.[0]
    if (items && items.length > 0 && isRecord(first) && typeof first.id === 'number') {
      const name = typeof first.name === 'string' ? first.name : `#${first.id}`
      return { id: first.id, name }
    }
  }
  return null
}

const FAKE_ADD_INTENT_PATTERN_EN = /\badd\b/i
/** Test trigger (#54): always calls search_catalog with empty arguments; answers in text once tools are switched off. */
const FAKE_EMPTY_ARGUMENTS_TRIGGER = 'leere argumente'
/** Test trigger (#54): writes the tool call into the answer text; makes the real call once the corrective hint is in the system prompt. */
const FAKE_TEXT_TOOL_CALL_TRIGGER = 'text-werkzeug'
/** Test trigger: a long answer streamed slowly, so "Abbrechen" can stop it midway. */
const FAKE_SLOW_TRIGGER = 'langsame antwort'
const FAKE_SLOW_CHUNK_DELAY_MS = 250
const FAKE_SLOW_TEXT = Array.from({ length: 60 }, (_, index) => `Wort${index + 1}`).join(' ')
/** Test trigger (#128): "zeige karte 46986414" calls get_card with that id. */
const FAKE_GET_CARD_PATTERN = /\bkarte\s+(\d+)\b/i
/** Test trigger (#128): an answer with reasoning before its text. */
const FAKE_REASONING_TRIGGER = 'denk nach'

/** Test trigger (#203): the same, with reasoning that takes a few seconds. */
const FAKE_SLOW_REASONING_TRIGGER = 'denk lange nach'
const FAKE_SLOW_REASONING_TEXT = 'Ich gehe die Karten der Reihe nach durch und wäge ab, welche am besten zusammenpassen.'

/** Test trigger (#203): reasoning and three tool calls in a row, then a Markdown answer; "lange recherche" does it slowly. */
const FAKE_RESEARCH_TRIGGER = 'recherche'
const FAKE_SLOW_RESEARCH_TRIGGER = 'lange recherche'
const FAKE_SLOW_RESEARCH_CHUNK_DELAY_MS = 500
const FAKE_RESEARCH_CALLS: FakeToolCall[] = [
  { toolName: 'search_catalog', input: { query: 'Blue-Eyes' } },
  { toolName: 'search_inventory', input: { query: 'Blue-Eyes' } },
  { toolName: 'list_decks', input: {} },
]
const FAKE_RESEARCH_TEXT = [
  'Die Recherche ist **fertig**. Das habe ich geprüft:',
  '',
  '- **Katalog:** alle Karten mit „Blue-Eyes“ im Namen',
  '- **Inventar:** welche davon du besitzt',
  '- **Decks:** wo sie schon stecken könnten',
  '',
  'Als Nächstes würde ich `Blue-Eyes White Dragon` dreimal einplanen.',
].join('\n')

/** Test trigger (#203): "baue ein deck" proposes a deck with the cards of the last search. */
const FAKE_CREATE_DECK_TRIGGER = 'baue ein deck'

/** Test trigger (#203): the provider fails for good, before any answer. */
const FAKE_PROVIDER_ERROR_TRIGGER = 'anbieter-fehler'

/** Test trigger (#203): an answer that reports a million output tokens, to use up a budget in one turn. */
const FAKE_EXPENSIVE_TRIGGER = 'teure antwort'
const FAKE_EXPENSIVE_OUTPUT_TOKENS = 1_000_000

/** The fake's text before its add_to_inventory proposal (ADR 0026). */
const FAKE_PROPOSAL_TEXT = 'Hier ist mein Vorschlag.'

function fakeText(text: string): FakeTurn {
  return { text, toolCalls: [] }
}

function fakeToolCall(toolName: string, input: Record<string, unknown> | string, text = ''): FakeTurn {
  return { text, toolCalls: [{ toolName, input }] }
}

/** What the fake model answers to one call: the ported script of the former engine plus the test triggers above. */
export function fakeTurn(options: Pick<FakeCallOptions, 'prompt' | 'toolChoice'>): FakeTurn {
  const prompt = options.prompt
  const system = fakeSystemText(prompt)
  const lastUserIndex = findLastIndexByRole(prompt, 'user')
  const lastUser = lastUserIndex >= 0 ? prompt[lastUserIndex] : undefined
  const afterLastUser = lastUserIndex >= 0 ? prompt.slice(lastUserIndex + 1) : []
  const toolRoundsThisTurn = afterLastUser.filter(message => message.role === 'tool').length
  const alreadyRanToolThisTurn = toolRoundsThisTurn > 0

  const text = fakeUserText(lastUser)
  const lower = text.toLowerCase()

  if (lower.includes(FAKE_EMPTY_ARGUMENTS_TRIGGER)) {
    return options.toolChoice?.type === 'none'
      ? fakeText('Ich kann das Werkzeug gerade nicht nutzen.')
      : fakeToolCall('search_catalog', '')
  }
  if (lower.includes(FAKE_SLOW_TRIGGER)) {
    return { text: FAKE_SLOW_TEXT, toolCalls: [], chunkDelayMs: FAKE_SLOW_CHUNK_DELAY_MS }
  }
  if (lower.includes(FAKE_EXPENSIVE_TRIGGER)) {
    return { text: 'Das war teuer.', toolCalls: [], outputTokens: FAKE_EXPENSIVE_OUTPUT_TOKENS }
  }
  if (lower.includes(FAKE_TEXT_TOOL_CALL_TRIGGER)) {
    if (alreadyRanToolThisTurn) {
      const items = fakeResultItems(fakeToolResultValue(prompt[findLastIndexByRole(prompt, 'tool')])) ?? []
      return fakeText(`Ich habe ${items.length} ${items.length === 1 ? 'Karte' : 'Karten'} gefunden.`)
    }
    return system.includes(TOOL_TEXT.textWrittenToolCallHint)
      ? fakeToolCall('search_catalog', { query: 'Dark Magician' })
      : fakeText('search_catalog {"query":"Dark Magician"}')
  }
  const getCard = text.match(FAKE_GET_CARD_PATTERN)
  if (getCard) {
    return alreadyRanToolThisTurn
      ? fakeText('Kartendetails gelesen.')
      : fakeToolCall('get_card', { id: Number(getCard[1]) })
  }
  if (lower.includes(FAKE_PROVIDER_ERROR_TRIGGER)) {
    throw new APICallError({ message: 'fake provider failure', url: 'https://fake.invalid', requestBodyValues: {}, statusCode: 500, isRetryable: false })
  }
  if (lower.includes(FAKE_RESEARCH_TRIGGER)) {
    const call = FAKE_RESEARCH_CALLS[toolRoundsThisTurn]
    return {
      text: call ? '' : FAKE_RESEARCH_TEXT,
      toolCalls: call ? [call] : [],
      ...(toolRoundsThisTurn === 0 ? { reasoning: 'Erst der Katalog, dann das Inventar, dann die Decks.' } : {}),
      ...(call && lower.includes(FAKE_SLOW_RESEARCH_TRIGGER) ? { chunkDelayMs: FAKE_SLOW_RESEARCH_CHUNK_DELAY_MS } : {}),
    }
  }
  if (lower.includes(FAKE_CREATE_DECK_TRIGGER)) {
    const card = alreadyRanToolThisTurn ? null : fakeFindLastSearchResultCard(prompt)
    return card
      ? fakeToolCall('create_deck', { name: `Deck mit ${card.name}`, cards: [{ catalogCardId: card.id, section: 'main', quantity: 3 }] }, FAKE_PROPOSAL_TEXT)
      : fakeText('Ich habe keine passende Karte gefunden.')
  }
  if (lower.includes(FAKE_SLOW_REASONING_TRIGGER)) {
    return { reasoning: FAKE_SLOW_REASONING_TEXT, text: 'Gründlich überlegt.', toolCalls: [], chunkDelayMs: FAKE_SLOW_CHUNK_DELAY_MS }
  }
  if (lower.includes(FAKE_REASONING_TRIGGER)) {
    return { reasoning: 'Ich überlege kurz.', text: 'Fertig überlegt.', toolCalls: [] }
  }

  const isSearchIntent = FAKE_SEARCH_INTENT_PATTERN.test(lower)
  // German trigger words, plus English "add" for English-UI tests.
  const isAddIntent = lower.includes('hinzufügen') || lower.includes('füge') || FAKE_ADD_INTENT_PATTERN_EN.test(lower)

  if (alreadyRanToolThisTurn) {
    if (isAddIntent) {
      // A successful proposal ended the turn: this follows a failed add call.
      return fakeText('Der Vorschlag hat nicht geklappt.')
    }
    const items = fakeResultItems(fakeToolResultValue(prompt[findLastIndexByRole(prompt, 'tool')]))
    const count = items?.length ?? 0
    const names = (items ?? []).flatMap(item => (isRecord(item) && typeof item.name === 'string') ? [item.name] : [])
    return fakeText(`Ich habe ${count} ${count === 1 ? 'Karte' : 'Karten'} gefunden: ${names.join(', ')}`)
  }
  if (fakeHasImage(lastUser)) {
    return fakeToolCall('search_catalog', { query: 'Dark Magician' }, 'Auf dem Bild sehe ich: Dark Magician.')
  }
  if (isSearchIntent) {
    return fakeToolCall('search_catalog', { query: fakeExtractSearchQuery(text) })
  }
  if (isAddIntent) {
    const card = fakeFindLastSearchResultCard(prompt)
    return card
      ? fakeToolCall('add_to_inventory', { items: [{ catalogCardId: card.id, quantity: fakeExtractQuantity(text) }] }, FAKE_PROPOSAL_TEXT)
      : fakeText('Ich habe keine passende Karte gefunden.')
  }
  return fakeText(`Testantwort: ${text}`)
}

// Fixed token counts (#203), so tests know what a turn costs.
const FAKE_OUTPUT_TOKENS = 100

function fakeUsage(noCache: number, cacheRead: number, output: number) {
  return {
    inputTokens: { total: noCache + cacheRead, noCache, cacheRead, cacheWrite: 0 },
    outputTokens: { total: output, text: output, reasoning: 0 },
  }
}

/** One fake answer as a language-model stream (the V4 stream parts a real provider produces). */
export function fakeStreamParts(turn: FakeTurn): FakeStreamPart[] {
  const parts: FakeStreamPart[] = [{ type: 'stream-start', warnings: [] }]
  const pieces = (text: string) => turn.chunkDelayMs ? text.split(/(?<= )/) : [text]
  if (turn.reasoning) {
    parts.push(
      { type: 'reasoning-start', id: 'fake-reasoning' },
      ...pieces(turn.reasoning).map(delta => ({ type: 'reasoning-delta' as const, id: 'fake-reasoning', delta })),
      { type: 'reasoning-end', id: 'fake-reasoning' },
    )
  }
  if (turn.text !== '') {
    parts.push(
      { type: 'text-start', id: 'fake-text' },
      ...pieces(turn.text).map(delta => ({ type: 'text-delta' as const, id: 'fake-text', delta })),
      { type: 'text-end', id: 'fake-text' },
    )
  }
  for (const call of turn.toolCalls) {
    const toolCallId = nextFakeToolCallId()
    const input = typeof call.input === 'string' ? call.input : JSON.stringify(call.input)
    if (turn.chunkDelayMs) {
      // Announced first, as a real provider does while it writes the arguments.
      parts.push(
        { type: 'tool-input-start', id: toolCallId, toolName: call.toolName },
        ...input.match(/.{1,6}/gs)!.map(delta => ({ type: 'tool-input-delta' as const, id: toolCallId, delta })),
        { type: 'tool-input-end', id: toolCallId },
      )
    }
    parts.push({ type: 'tool-call', toolCallId, toolName: call.toolName, input })
  }
  const toolCalls = turn.toolCalls.length > 0
  parts.push({
    type: 'finish',
    finishReason: { unified: toolCalls ? 'tool-calls' : 'stop', raw: toolCalls ? 'tool_calls' : 'stop' },
    usage: fakeUsage(800, 200, turn.outputTokens ?? FAKE_OUTPUT_TOKENS),
  })
  return parts
}

export function createFakeLanguageModel(): AssistantLanguageModel {
  const model = new MockLanguageModelV4({
    provider: 'fake',
    modelId: FAKE_MODEL_ID,
    doStream: async (options) => {
      const turn = fakeTurn(options)
      return {
        stream: simulateReadableStream({
          chunks: fakeStreamParts(turn),
          initialDelayInMs: null,
          chunkDelayInMs: turn.chunkDelayMs ?? null,
        }),
      }
    },
  })
  return { id: FAKE_MODEL_ID, modelFor: () => model }
}

// --- Fake title model (#129) ------------------------------------------------------

/** Test trigger (#129): the fake title model fails for a conversation whose first message contains it. */
const FAKE_TITLE_FAILURE_TRIGGER = 'titel-fehler'
const FAKE_TITLE_WORDS = 4

/** The text of one delimited block of the title prompt (`buildTitlePrompt`), after `label`. */
function fakeTitleBlock(text: string, label: string): string {
  const start = text.indexOf(`${label}\n${TITLE_PROMPT_DELIMITERS.open}\n`)
  if (start < 0) {
    return ''
  }
  const from = start + label.length + TITLE_PROMPT_DELIMITERS.open.length + 2
  const end = text.indexOf(`\n${TITLE_PROMPT_DELIMITERS.close}`, from)
  return (end < 0 ? text.slice(from) : text.slice(from, end)).trim()
}

/**
 * What the fake title model answers: "Thema: <the first 4 words of the
 * first message>" in German ("Topic: …" in English; the answer's words when
 * the message has no text, "Foto" when neither has). Throws for a first
 * message with `titel-fehler`, so the fallback (the first message stays the
 * title) is testable.
 */
export function fakeTitle(options: Pick<FakeCallOptions, 'prompt'>): string {
  const system = fakeSystemText(options.prompt)
  const input = options.prompt.flatMap(message => message.role === 'user' ? [fakeUserText(message)] : []).join('\n')
  const userText = fakeTitleBlock(input, TITLE_PROMPT_DELIMITERS.user)
  if (userText.toLowerCase().includes(FAKE_TITLE_FAILURE_TRIGGER)) {
    throw new Error('fake title failure')
  }
  const source = userText !== '' ? userText : fakeTitleBlock(input, TITLE_PROMPT_DELIMITERS.answer)
  const prefix = system.includes(TITLE_LANGUAGE_INSTRUCTION.de) ? 'Thema' : 'Topic'
  const words = source.split(/\s+/).filter(Boolean).slice(0, FAKE_TITLE_WORDS)
  return `${prefix}: ${words.length > 0 ? words.join(' ') : 'Foto'}`
}

/** The fake title model: answers `fakeTitle` (deterministic, no network). */
export function createFakeTitleModel(): LanguageModel {
  return new MockLanguageModelV4({
    provider: 'fake',
    modelId: FAKE_MODEL_ID,
    doGenerate: async options => ({
      content: [{ type: 'text', text: fakeTitle(options) }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: fakeUsage(200, 0, 10),
      warnings: [],
    }),
  })
}
