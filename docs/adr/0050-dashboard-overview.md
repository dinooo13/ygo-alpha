# 0050: The dashboard's numbers over all decks and cards

## Status

Accepted (#240). Applies [0036](0036-physical-and-virtual-decks.md) to several
decks at once, and extends point 3 of [0043](0043-cardmarket-prices.md), which
listed the answers that carry prices, by one more: the dashboard's.

## Context

The dashboard showed three counts. #240 asks for the state behind them: how
ready the decks are, which cards are missing, what the most valuable cards are,
and a way to ask the assistant. Each of these already has a page of its own that
says it for one deck or one card, so the dashboard must not say it differently.

## Decision

1. **One request, `GET /api/dashboard`.** It has every count and list, worked out
   together: the prices of the stacks are read once for the value and for the
   most valuable cards. The database is SQLite in the same process, so several
   requests would not run side by side anyway. The page asks for it, the profile
   and the assistant's status at the same time.
2. **A shared shortage counts once.** By 0036 each of two decks that play the same
   3 owned copies misses 3. Adding that up says 6, but 3 more copies serve both.
   So over all physical decks a card's shortage is what they need together, minus
   what is owned, at least 0. For a card only one deck plays, that is the number
   of the deck page; else it is never below any one deck's. The list names the
   decks ("+1" opens all of them), so a larger number explains itself. "+" wishes for this number.
   Nothing is allocated here either.
3. **A deck row says what the deck list says**, with the same numbers and pills
   (`useDeckStatus`). "Ready" is new and means complete *and* legal in a format.
   A deck without a format shows only that its cards are owned, since nothing is
   known about its rules.
4. **A card that isn't owned has the lowest price of all its products**, "from
   €0.05" if there are several. It has no printing that could pick one, and any
   printing will do for a deck. The other rules of 0043 stay: owners only, the
   source and the day next to the prices, "—" without a price. While prices are
   off, the value, the prices and the third list are gone.
5. **The most valuable cards are printings, not entries.** Copies of one printing
   in two collections are one row. A range counts with its lowest price, as in
   the sums. No price, no row.
6. **The assistant bar only fills the composer.** What was typed or clicked goes
   to a new chat, and the user sends it there. It is kept in memory, not in the
   URL, so that no link from elsewhere can put words into the composer. The bar
   is not there without a model, and locked while the budget is used up
   ([0039](0039-assistant-usage-budget.md)).

## Alternatives considered

- **Adding up what each deck misses:** simple, but a shopping list that is too
  long.
- **Sending a question at once:** a click on the dashboard would cost budget, and
  the text could no longer be changed.
- **The chip "Most valuable cards" from the issue:** the assistant doesn't get
  prices (0043), so it could not answer.

## Consequences

- The legality of every deck is worked out on each visit, as the deck list does
  for its page.
- If the browser has to load the page anew on the way to the chat, as after a
  deploy, the question is lost and has to be typed again. A copy in the
  browser's storage isn't worth it for one line.
- The numbers are as old as the page. A card put on the wishlist here shows at
  once; the rest changes with the next visit.
- Tournaments have no date ([0008](0008-tournament-model.md)), so the card shows
  the newest one that is open for registration or running, instead of "the next".
