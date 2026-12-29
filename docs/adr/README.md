# Architecture Decision Records

Records of structural decisions (data schema, persistence, auth, core
dependencies, cross-cutting patterns). See
[`docs/WORKFLOW.md` §5](../WORKFLOW.md#5-when-to-write-an-adr) for when to
add one. Don't rewrite an accepted ADR to reverse it — add a new one and
mark the old as superseded.

| # | Title | Status |
|---|-------|--------|
| [0001](0001-card-catalog-data-model.md) | Card catalog data model and YGOPRODeck import | Accepted (admin endpoint gate superseded by [0027](0027-invite-code-and-admin-token.md)) |
| [0002](0002-owned-card-inventory-data-model.md) | Owned-card inventory data model | Accepted (collector parts superseded by [0017](0017-inventory-without-collector-details.md); printing back with [0034](0034-inventory-printings.md)) |
| [0003](0003-client-side-ocr-and-speech-entry.md) | Client-side OCR and speech entry, server-side matching | Accepted |
| [0004](0004-deck-data-model.md) | Deck data model | Accepted (cross-deck availability superseded by [0036](0036-physical-and-virtual-decks.md)) |
| [0005](0005-rule-format-model.md) | Rule format model | Accepted |
| [0006](0006-ai-deck-assistant.md) | AI deck assistant | Superseded by [0011](0011-deck-assistance-in-chat.md) |
| [0007](0007-sharing-and-profile-model.md) | Sharing and profile model | Accepted |
| [0008](0008-tournament-model.md) | Tournament model | Accepted (scoring, byes, draws and pairing swaps partially superseded by [0031](0031-tournament-league-scoring.md)) |
| [0009](0009-openai-compatible-assistant-provider.md) | OpenAI-compatible assistant provider | Accepted (structured-output parts superseded by [0011](0011-deck-assistance-in-chat.md), the no-SDK transport by [0020](0020-assistant-on-the-ai-sdk.md); `NUXT_ASSISTANT_MODELS` removed by [0039](0039-assistant-usage-budget.md)) |
| [0010](0010-chat-assistant-with-tools.md) | Chat assistant with tools | Accepted (partly superseded by [0011](0011-deck-assistance-in-chat.md); engine parts by [0020](0020-assistant-on-the-ai-sdk.md)) |
| [0011](0011-deck-assistance-in-chat.md) | Deck assistance in the chat assistant | Accepted (deck link superseded by [0021](0021-no-deck-link-in-assistant-conversations.md)) |
| [0012](0012-deck-cover-card.md) | Deck cover card chosen by the user | Accepted |
| [0013](0013-english-url-scheme.md) | English URL scheme and permanent redirects from German paths | Accepted (`/decks/assistent` target changed by [0021](0021-no-deck-link-in-assistant-conversations.md)) |
| [0014](0014-ui-internationalisation.md) | UI internationalisation (German and English) | Accepted |
| [0015](0015-german-card-data.md) | German card data and card display language | Accepted (implemented: F3a–F3c); UI credit superseded by [0017](0017-inventory-without-collector-details.md) |
| [0016](0016-visual-design-system.md) | Visual design system and theming (Duel Arena) | Accepted |
| [0017](0017-inventory-without-collector-details.md) | Inventory without collector details | Accepted (printing part superseded by [0034](0034-inventory-printings.md)) |
| [0018](0018-product-name-ygo-alpha.md) | Product name "YGO Alpha" | Accepted |
| [0019](0019-retired-catalog-cards.md) | Retired catalog cards | Accepted (extended by [0024](0024-passcode-aliases-and-catalog-cleanup.md)) |
| [0020](0020-assistant-on-the-ai-sdk.md) | The chat assistant on the Vercel AI SDK | Accepted, implemented (84a–84c); per-turn deck context removed by [0021](0021-no-deck-link-in-assistant-conversations.md); proposals end the turn: [0026](0026-proposal-ends-the-assistant-turn.md); model picker superseded by [0039](0039-assistant-usage-budget.md) |
| [0021](0021-no-deck-link-in-assistant-conversations.md) | No deck link in assistant conversations | Accepted (`deck_id` dropped by migration 0017, #137) |
| [0022](0022-classic-plus-format.md) | Classic Plus as a built-in format with its own banlist | Accepted |
| [0023](0023-markdown-in-assistant-answers.md) | Markdown in assistant answers | Accepted |
| [0024](0024-passcode-aliases-and-catalog-cleanup.md) | Passcode aliases and catalog cleanup | Accepted (extended by [0025](0025-primary-artwork-and-set-facet.md)) |
| [0025](0025-primary-artwork-and-set-facet.md) | Primary artwork and the set facet | Accepted (German images of the same artwork: [0042](0042-german-list-images.md)) |
| [0026](0026-proposal-ends-the-assistant-turn.md) | A proposal ends the assistant turn | Accepted |
| [0027](0027-invite-code-and-admin-token.md) | Invite-only sign-up and an admin token for the catalog syncs | Accepted |
| [0028](0028-plesk-deployment.md) | Deployment to the Plesk host | Accepted (remote steps moved into a forced command by [0033](0033-deploy-key-forced-command.md)) |
| [0029](0029-security-headers.md) | Security headers and a hash-based Content Security Policy | Accepted |
| [0030](0030-edison-format.md) | Edison as a built-in format with a static banlist | Accepted |
| [0031](0031-tournament-league-scoring.md) | Tournament scoring, byes, no draws, league tables and withdrawing | Accepted |
| [0032](0032-collections-built-by-moving-copies.md) | Collections are built by moving copies out of the inventory | Accepted |
| [0033](0033-deploy-key-forced-command.md) | The deploy key runs one fixed script | Accepted |
| [0034](0034-inventory-printings.md) | Printings in the inventory | Accepted (images per printing: [0038](0038-drawn-printing-cards.md); artwork added to the identity by [0041](0041-artwork-of-owned-copies.md)) |
| [0035](0035-published-docker-image.md) | A published Docker image on GHCR | Accepted |
| [0036](0036-physical-and-virtual-decks.md) | Physical and virtual decks | Accepted |
| [0037](0037-master-duel-format.md) | Master Duel as a built-in format with a hand-refreshed banlist | Accepted |
| [0038](0038-drawn-printing-cards.md) | Drawn printing cards in the card language | Accepted (artwork of a drawn printing: [0041](0041-artwork-of-owned-copies.md); "no foil" replaced by [0045](0045-rarity-effects.md)) |
| [0039](0039-assistant-usage-budget.md) | One assistant model and a usage budget per user | Accepted |
| [0040](0040-automatic-catalog-update.md) | A daily catalog update and one update at a time | Accepted |
| [0041](0041-artwork-of-owned-copies.md) | The artwork of owned copies | Accepted (Cardmarket product added to the identity by [0044](0044-picked-cardmarket-product.md)) |
| [0042](0042-german-list-images.md) | Drawn German images in the lists | Accepted |
| [0043](0043-cardmarket-prices.md) | Cardmarket prices for owned printings | Accepted (picking the exact product: [0044](0044-picked-cardmarket-product.md); prices on the dashboard, also of cards not owned: [0050](0050-dashboard-overview.md)) |
| [0044](0044-picked-cardmarket-product.md) | The Cardmarket product of owned copies | Accepted |
| [0045](0045-rarity-effects.md) | The look of a rarity on the drawn card | Accepted (Grand Master Rare and extended art: [0046](0046-extended-art.md)) |
| [0046](0046-extended-art.md) | Extended art on the drawn card | Accepted |
| [0048](0048-inventory-backup-file.md) | The inventory as a file | Accepted |
| [0050](0050-dashboard-overview.md) | The dashboard's numbers over all decks and cards | Accepted |
