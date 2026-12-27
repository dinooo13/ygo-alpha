// An answer's parts as the thread shows them (#203): text and proposals at
// their place, and everything the model did in between (its reasoning and its
// tool calls) as groups, the work log.

import type { AssistantActionView } from '~~/shared/assistant-chat'
import type { AssistantUIMessagePart } from '~~/shared/assistant-ui'
import { isToolPart, toolPartOutcome } from '~/utils/assistant-tool-activity'
import type { AssistantToolPartLike } from '~/utils/assistant-tool-activity'

type ReasoningPart = Extract<AssistantUIMessagePart, { type: 'reasoning' }>

/** One line of the work log. `busy`: still going on in the running turn. */
export type WorkLogRow = { key: string, busy: boolean } & (
  | { type: 'reasoning', part: ReasoningPart }
  | { type: 'tool', part: AssistantToolPartLike }
)

export type AnswerSegment = { key: string } & (
  | { type: 'text', text: string, streaming: boolean }
  | { type: 'action', action: AssistantActionView }
  | { type: 'work', rows: WorkLogRow[], running: boolean }
)

/**
 * Splits an answer into segments, in order. Reasoning and tool calls in a row
 * form one group; text or a proposal ends it, so a proposal stands right under
 * the calls that made it. Empty text (some models send it between two calls)
 * and finished reasoning without text are left out. `running`: the turn still
 * works on this answer; then its last group is running, too.
 *
 * A segment's key is the index of its first part. Parts are only ever added at
 * the end, so it stays the same while the answer streams.
 */
export function buildAnswerSegments(parts: readonly AssistantUIMessagePart[], running: boolean): AnswerSegment[] {
  const segments: AnswerSegment[] = []

  const addRow = (key: string, row: WorkLogRow) => {
    const last = segments.at(-1)
    if (last?.type === 'work') {
      last.rows.push(row)
    }
    else {
      segments.push({ type: 'work', key, rows: [row], running: false })
    }
  }

  parts.forEach((part, index) => {
    const key = String(index)
    if (part.type === 'text') {
      if (part.text.trim() !== '') {
        segments.push({ type: 'text', key, text: part.text, streaming: running && part.state === 'streaming' })
      }
    }
    else if (part.type === 'data-action') {
      segments.push({ type: 'action', key, action: part.data })
    }
    else if (part.type === 'reasoning') {
      const busy = running && part.state === 'streaming'
      if (busy || part.text.trim() !== '') {
        addRow(key, { type: 'reasoning', key, busy, part })
      }
    }
    else if (isToolPart(part)) {
      addRow(key, { type: 'tool', key, busy: running && toolPartOutcome(part).state === 'running', part })
    }
  })

  const last = segments.at(-1)
  if (last?.type === 'work') {
    last.running = running
  }
  return segments
}

/** What a group's one-line summary counts: its tool calls, and how many of them failed. */
export function summarizeWorkLog(rows: readonly WorkLogRow[]): { steps: number, failed: number } {
  const tools = rows.flatMap(row => row.type === 'tool' ? [row.part] : [])
  return { steps: tools.length, failed: tools.filter(part => toolPartOutcome(part).state === 'error').length }
}

/** Whether a group folds into its summary: a single line stays as it is, and thoughts alone are no steps. */
export function hasWorkLogSummary(rows: readonly WorkLogRow[]): boolean {
  return rows.length > 1 && rows.some(row => row.type === 'tool')
}
