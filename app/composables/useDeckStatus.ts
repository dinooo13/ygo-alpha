export interface DeckStatusFields {
  cardCount: number
  missingCount: number
  /** Physical or virtual (#184); older fixtures lack both, read null-safely. */
  physical?: boolean
  /** Copies owned but held by the user's other physical decks (#184). */
  inOtherDecksCount?: number
}

export interface DeckStatusPill {
  key: 'virtual' | 'empty' | 'missing' | 'inOtherDecks' | 'complete'
  label: string
  color: 'neutral' | 'success' | 'error' | 'warning' | 'info'
  icon?: string
}

/**
 * The ownership pills of a deck, on the deck list and the dashboard.
 *
 * An empty deck is neither complete nor missing anything — it is just empty.
 * "Vollständig"/"N fehlen" read as "the deck is tournament-ready", but this
 * badge is purely about ownership — `complete` really means "every deck
 * card is in the inventory" (server/utils/decks.ts) — so the wording spells
 * that out explicitly (UX review #12).
 *
 * A physical deck (#184, ADR 0036) can lack copies two ways: not owned at all
 * (red) and owned but held by other physical decks (amber); both pills show
 * when both apply. A virtual deck shows a "Virtual" badge instead.
 */
export function useDeckStatus() {
  const { t } = useI18n()
  const count = useCount()

  return (deck: DeckStatusFields): DeckStatusPill[] => {
    if (deck.physical === false) {
      return [{ key: 'virtual', label: t('decks.kind.virtual'), color: 'info', icon: 'i-lucide-cloud' }]
    }
    if (deck.cardCount === 0) {
      return [{ key: 'empty', label: t('decks.list.status.empty'), color: 'neutral' }]
    }
    const pills: DeckStatusPill[] = []
    if (deck.missingCount > 0) {
      pills.push({ key: 'missing', label: count('decks.list.status.missing', deck.missingCount), color: 'error' })
    }
    const inOtherDecks = deck.inOtherDecksCount ?? 0
    if (inOtherDecks > 0) {
      pills.push({ key: 'inOtherDecks', label: count('decks.list.status.inOtherDecks', inOtherDecks), color: 'warning' })
    }
    return pills.length > 0 ? pills : [{ key: 'complete', label: t('decks.list.status.complete'), color: 'success' }]
  }
}
