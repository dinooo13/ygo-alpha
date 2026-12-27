// Pure helpers for "Paste list" in the format editor (#218): which pasted
// lines to look up, and what their quick entry matches mean for one rule.
import { foldCardName } from '~~/shared/card-name-fold'
import { isCommentLine, parseSectionHeader } from '~~/shared/decklist'
import { CERTAIN_MATCHES, createEntryRow, MAX_ENTRY_LINES } from '~/utils/card-entry'
import type { EntryCandidate, EntryRow, EntrySuggestResult, ParsedEntryLine } from '~/utils/card-entry'

/** Far more than a rule holds (MAX_FILTER_ENTRIES), so only a wrong paste gets there. */
export const MAX_CARD_LIST_LINES = 500

// A quantity on its own ("3", "3x", a column of a pasted table) or only
// separators: the server finds no card in it and rejects a request of nothing else.
// So the card named "7" needs its passcode here, as in quick entry.
const NO_CARD_LINE = /^(?:\d{1,3}\s*[x×*]?|[\s,;]*)$/i

/** The distinct lines to look up: no blank lines, comments or headers ("Monster"), as in quick entry. */
export function cardListLines(text: string): string[] {
  const lines = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    const key = trimmed.toLowerCase()
    if (!NO_CARD_LINE.test(trimmed) && !isCommentLine(trimmed) && parseSectionHeader(trimmed) === null && !lines.has(key)) {
      lines.set(key, trimmed)
    }
  }
  return [...lines.values()]
}

/** The lines in batches `/api/inventory/entry/suggest` accepts. */
export function chunkCardListLines(lines: string[]): string[][] {
  const chunks: string[][] = []
  for (let index = 0; index < lines.length; index += MAX_ENTRY_LINES) {
    chunks.push(lines.slice(index, index + MAX_ENTRY_LINES))
  }
  return chunks
}

export interface CardListMatches {
  /** Cards to add without asking. */
  cards: EntryCandidate[]
  /** Certain cards the rule already had, or that the list names twice. */
  skipped: number
  /** Lines the user has to decide on: uncertain ones and those without a match. */
  open: EntryRow[]
}

/**
 * A set code decides on its own only when the line has no name beside it, or
 * that card's name: in "Dark Magican (LOB-001)" one of the two is wrong.
 */
function setCodeFitsName(candidate: EntryCandidate, input: ParsedEntryLine): boolean {
  if (candidate.matchedBy !== 'set_code' || input.query === input.setCode) {
    return true
  }
  return [candidate.name, candidate.nameDe ?? ''].some(name => foldCardName(name) === foldCardName(input.query))
}

/**
 * Sorts the matches for a rule that already holds `cardIds`. Stricter than
 * quick entry's preselection, because these cards are added without a review:
 * the line has to name exactly one card by name, set code or passcode. A
 * similar name stays open, with quick entry's preselection.
 */
export function sortCardListMatches(results: EntrySuggestResult[], cardIds: number[]): CardListMatches {
  const taken = new Set(cardIds)
  const cards: EntryCandidate[] = []
  const open = new Map<string, EntryRow>()
  let skipped = 0

  for (const result of results) {
    const certain = result.candidates.filter(candidate => CERTAIN_MATCHES.includes(candidate.matchedBy))
    const [card] = certain
    if (!card || certain.length > 1 || !setCodeFitsName(card, result.input)) {
      const row = createEntryRow(result)
      // The same line can come back from two batches ("Kuribo", "2x Kuribo").
      const key = `${row.query.toLowerCase()}|${row.setCode ?? ''}`
      if (!open.has(key)) {
        // The line contradicts itself or names two cards, so no card is preselected.
        open.set(key, card ? { ...row, selectedCardId: null } : row)
      }
    }
    else if (taken.has(card.cardId)) {
      skipped += 1
    }
    else {
      taken.add(card.cardId)
      cards.push(card)
    }
  }

  return { cards, skipped, open: [...open.values()] }
}
