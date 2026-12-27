// The work log of an answer (app/utils/assistant-work-log.ts, #203): which
// parts form a group, what stays outside of it, and what its summary counts.

import { describe, expect, it } from 'vitest'
import type { AssistantUIMessagePart } from '~~/shared/assistant-ui'
import { buildAnswerSegments, hasWorkLogSummary, summarizeWorkLog } from '~/utils/assistant-work-log'
import type { AnswerSegment } from '~/utils/assistant-work-log'
import { pendingAction } from './fixtures/assistant-ui'

const text = (value: string, state: 'streaming' | 'done' = 'done'): AssistantUIMessagePart => ({ type: 'text', text: value, state })
const reasoning = (value: string, state: 'streaming' | 'done' = 'done'): AssistantUIMessagePart => ({ type: 'reasoning', text: value, state })
const tool = (name: string, state = 'output-available'): AssistantUIMessagePart =>
  ({ type: `tool-${name}`, toolCallId: name, state, input: {}, output: { result: [] }, errorText: 'x' }) as unknown as AssistantUIMessagePart
const action: AssistantUIMessagePart = { type: 'data-action', id: 'action-1', data: pendingAction() }
const step: AssistantUIMessagePart = { type: 'step-start' }

/** "work(2)", "text", "action" per segment. */
function shape(segments: AnswerSegment[]): string[] {
  return segments.map(segment => segment.type === 'work' ? `work(${segment.rows.length})${segment.running ? '*' : ''}` : segment.type)
}

function rowsOf(parts: AssistantUIMessagePart[], running = false) {
  const segment = buildAnswerSegments(parts, running)[0]
  return segment?.type === 'work' ? segment.rows : []
}

describe('buildAnswerSegments', () => {
  it.each<[string, AssistantUIMessagePart[], string[]]>([
    ['one group over several model steps', [step, reasoning('Hm.'), tool('list_decks'), step, tool('list_formats'), step, text('Fertig.')], ['work(3)', 'text']],
    ['text between two calls ends the group', [tool('list_decks'), text('Moment.'), tool('list_formats'), text('Fertig.')], ['work(1)', 'text', 'work(1)', 'text']],
    ['empty text doesn\'t', [tool('list_decks'), text('\n'), tool('list_formats')], ['work(2)']],
    ['a proposal stands right under its group', [tool('get_deck'), tool('create_deck'), action, text('So?')], ['work(2)', 'action', 'text']],
    ['reasoning without text is left out', [reasoning(''), text('Hallo.')], ['text']],
    ['nothing at all', [step], []],
  ])('%s', (_label, parts, expected) => {
    expect(shape(buildAnswerSegments(parts, false))).toEqual(expected)
  })

  it('marks only the last group of a running answer as running', () => {
    expect(shape(buildAnswerSegments([tool('list_decks'), text('Moment.'), tool('get_deck', 'input-available')], true))).toEqual(['work(1)', 'text', 'work(1)*'])
    expect(shape(buildAnswerSegments([tool('list_decks'), text('Fertig', 'streaming')], true))).toEqual(['work(1)', 'text'])
  })

  it('marks what goes on right now, and nothing once the turn is over', () => {
    const parts = [tool('list_decks'), tool('get_deck', 'input-streaming'), reasoning('', 'streaming')]
    expect(rowsOf(parts, true).map(row => row.busy)).toEqual([false, true, true])
    expect(rowsOf(parts, false).map(row => row.busy)).toEqual([false, false])
    expect(buildAnswerSegments([text('Fer', 'streaming')], true)).toMatchObject([{ streaming: true }])
    expect(buildAnswerSegments([text('Fer', 'streaming')], false)).toMatchObject([{ streaming: false }])
  })

  it('keeps the keys while the answer grows', () => {
    const parts = [reasoning('Hm.'), tool('list_decks'), text('Fertig.'), tool('get_deck')]
    const keys = (count: number) => buildAnswerSegments(parts.slice(0, count), true).map(segment => segment.key)
    expect(keys(4).slice(0, 2)).toEqual(keys(3))
    expect(new Set(keys(4)).size).toBe(3)
  })
})

describe('the summary of a group', () => {
  it('counts tool calls, not thoughts, and the failed ones', () => {
    expect(summarizeWorkLog(rowsOf([reasoning('Hm.'), tool('list_decks'), tool('get_deck', 'output-error')]))).toEqual({ steps: 2, failed: 1 })
  })

  it('is for more than one line with a tool call among them', () => {
    expect(hasWorkLogSummary(rowsOf([tool('list_decks')]))).toBe(false)
    expect(hasWorkLogSummary(rowsOf([reasoning('Hm.'), reasoning('Aha.')]))).toBe(false)
    expect(hasWorkLogSummary(rowsOf([reasoning('Hm.'), tool('list_decks')]))).toBe(true)
  })
})
