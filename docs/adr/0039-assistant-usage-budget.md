# 0039: One assistant model and a usage budget per user

## Status

Accepted (#203). Supersedes the model picker that came with the client of
[0020](0020-assistant-on-the-ai-sdk.md) (step 84b; no record of its own) and
removes `NUXT_ASSISTANT_MODELS` from the configuration of
[0009](0009-openai-compatible-assistant-provider.md).

## Context

The assistant runs on one shared provider subscription. To open the hosted app
to a handful of users, one of them must not be able to use up the allowance of
all. The model picker works against that: what a turn costs, and which quirks it
has, depended on the user's choice.

## Decision

### One model, no picker

`deepseek-v4.1-flash` is the default of `NUXT_ASSISTANT_MODEL` and answers
every turn. OpenCode Go lists it with image input
(<https://opencode.ai/zen/go/v1/models>, fetched 2026-12-27), so turns with
photos use it too; `NUXT_ASSISTANT_VISION_MODEL` stays as an override for other
providers. The picker, its cookie, `NUXT_ASSISTANT_MODELS` and the `model` field
of a turn request are gone; a `model` that an old client still sends is
ignored. The model that answered is still stored with the answer.

### Every model call is recorded

`assistant_usage` (migration 0021) has one row per chat turn, summed over its
model calls and written after each of them, and one per title call: input,
cached input and output tokens, the model, and the cost in whole micro-dollars.
A cancelled or failed turn keeps what was reported until then. The rows
outlive their conversation (deleting one doesn't free budget) and go with the
account.

### Prices are configuration

`NUXT_ASSISTANT_PRICES` holds US dollars per 1M tokens by model id, on top of
built-in prices for the two default models. OpenCode Go lists
`deepseek-v4.1-flash` at 0.15 input, 0.003 cached input and 0.60 output (same
source). A model without a price counts at a fallback price (`"*"`), never as
free.

### Three rolling windows, checked before a turn starts

`NUXT_ASSISTANT_LIMITS_BUDGET_5H`, `_WEEK` and `_MONTH` limit what a user's
usage may cost in the last 5 hours, 7 days and 30 days. An empty value turns
its window off, so a self-hosted install has no limits unless it sets some.
Users on `NUXT_ASSISTANT_LIMITS_EXEMPT_EMAILS` have no budget.

- **Refused before it starts.** Once a window is used up, a turn gets 429
  `budget_exhausted` with the time it frees up, before anything is stored. A
  turn that runs finishes, so a user can overshoot by one turn (bounded by
  `NUXT_ASSISTANT_LIMITS_MAX_TOOL_ROUNDS`). Titles are skipped, not refused.
- **Rolling, not calendar.** A row counts until exactly the window's length
  after it was made. A window is free again when enough of the oldest usage
  has dropped out.
- **Invalid amounts close the window.** `1,50` counts as 0 and is logged:
  a typo must not lift the cap. The other `NUXT_ASSISTANT_LIMITS_*` fall back
  to their defaults instead.

### The user sees shares, never amounts

`GET /api/assistant/usage` returns each window's used share and reset time. The
composer shows the fullest window as a ring with its percent, and all windows
on click. Used up, the composer is locked and says when it works again; it
unlocks by itself, after asking the server. A message the server refused goes
back into the composer, since it was never stored. Reset times depend on the
browser's time zone, so nothing about usage is rendered on the server.

### What a turn leaves behind is data, not text

The redesigned thread (part 3 of #203) shows two things that have to survive a
reload:

- **Cancelled.** An answer cut off by "Abbrechen" (or a closed page) is stored
  with `metadata.cancelled` and the text as it was; the thread shows
  "Abgebrochen" with a retry. Before, "… (abgebrochen)" was appended to the
  text, in the language of that turn. It is kept even when nothing had come
  yet. The model reads a note at the end of such an answer in its history
  (`withCancelledNotes`). Older answers keep their marker in the text.
- **Reasoning time.** The server measures each reasoning part and writes
  `providerMetadata.ygo.durationMs` to its end chunk, which the AI SDK keeps on
  the part ("Nachgedacht · 4 s"). Older and cut-off reasoning has none.

An action card is built from the stored proposal as well, in the reader's
language. The summary stored with it is only the fallback for old proposals
without card names. No state was added: `failed`, which an action gets when it
no longer fits the user's data, shows as "Veraltet".

### The thread trusts the server, not itself

A page can fall behind: its connection broke, it was left while the turn went
on (leaving doesn't stop one), or another tab wrote to the conversation. A retry
from such a page could delete an answer nobody has seen.

- **Running.** `GET …/messages` carries `running`, read from the turn lock,
  which knows the conversation of each user's turn. The thread shows its
  "working" line, sends nothing, and asks every 2 seconds until the turn is
  done. After a restart of the server the lock is empty, so this ends by itself.
  A conversation deleted meanwhile shows as unavailable. A message that would go
  out while a turn runs lands in the composer.
- **The last question decides.** What the thread offers depends on the state of
  its last question; the table is at `useAssistantChat`. An error belongs to the
  last attempt at that question: the next attempt or message ends it.
- **Retry asks first.** The thread loads the stored state, then sends a question
  the server never got again (under its own id, so it is stored once), shows an
  answer that has arrived, or has the question answered again. If another tab
  asked something newer, it only shows that.
- **Stale views are refused.** A regenerate names the last message its page
  knows (`lastMessageId`, optional for tabs opened before). If the stored one is
  another, the turn gets 409 `conversation_changed` before anything is deleted,
  and the page loads the thread again.
- **Photos go along.** They are still never stored
  ([0010](0010-chat-assistant-with-tools.md)). While the thread is open it keeps
  the photos sent from it and passes them with a regenerate (`files`, the same
  limits, as many as the question had). Without them no retry is offered, since
  the model would answer without seeing the photo; the thread asks to attach it
  again.
- **The first message survives a page load.** The start page hands it to the new
  thread in memory. After a deploy Nuxt turns that navigation into a page load,
  so a copy waits in `sessionStorage` (without its photos if they don't fit). It
  comes back as a draft, is never sent by itself, and not at all if the thread
  already has the message. It goes once the message was sent, and on sign-out.

## Not modelled

- **Peak hours.** Go doubles this model's prices Monday to Friday 01:00–04:00
  and 06:00–10:00 UTC. The built-in prices are the off-peak ones, so usage at
  those hours counts half of what it costs.
- **Calls without reported usage.** The provider reports tokens at the end of a
  model call. A call that is cancelled or breaks off reports none and counts as
  free; the finished calls of the same turn count.

## Consequences

- The recorded cost is our own estimate, not the provider's bill.
- Changing a price doesn't change what is already recorded.
- An install on another provider than OpenCode Go has to set
  `NUXT_ASSISTANT_MODEL`; before, an OpenAI key alone was enough.
- Another default model needs a built-in price, or it counts at the fallback.
