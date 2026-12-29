// Maps a catalog card to the data object of the drawing library, which draws
// the printing in the browser (ADR 0038). Pure: no library import here.

import { cardFrame } from '~~/shared/card-frame'
import type { CardFrame } from '~~/shared/card-frame'
import { pickCardDesc, pickCardName } from '~~/shared/card-text'
import type { AppLocale } from '~~/shared/locale'
import { artworkUrl } from '~/utils/artwork-url'
import type { CatalogCardDetail } from '~/utils/card-detail'
import { cardValueKey } from '~/utils/card-values'
import { extendedBorder } from './extended-art'
import type { ExtendedBorder } from './extended-art'

/** What is drawn on a card; a `CatalogCardDetail` has it. */
export interface PrintingCardSource {
  card: Pick<CatalogCardDetail['card'], 'id' | 'name' | 'nameDe' | 'type' | 'frameType' | 'desc' | 'descDe' | 'race'
    | 'attribute' | 'atk' | 'def' | 'level' | 'linkval' | 'scale' | 'linkMarkers' | 'typeLine'>
  images: Array<{ id: number }>
}
type PrintingCard = PrintingCardSource['card']

/** The library's fields we set, plus some of our own that its subclass reads. */
export interface PrintingCardData {
  /** Always the English layout; the German words come from the fields below. */
  language: 'en'
  /** Ours: which attribute icons to use (`attribute-dark-de`). */
  labelLocale: AppLocale
  /** Ours: "Zauberkarte" / "Fallenkarte", '' for monsters. */
  spellTrapLabel: string
  cardLayout: 'monster' | 'pendulum' | 'spell' | 'trap'
  name: string
  attribute: string
  spellTrapIcon: string
  artwork: string
  monsterFrame: string
  pendulumFrame: string
  level: number
  rank: number
  pendulumScale: number
  pendulumEffect: string
  monsterTypeLine: string
  atk: number
  def: number
  linkArrows: number[]
  cardText: string
  cardNumber: string
  password: string
  roundCorners: false
  renderScale: number
  /** Ours: the artwork over the whole card (ADR 0046); left out = the normal one. */
  extended?: ExtendedBorder
}

export interface PrintingCardOptions {
  /** The set code of the chosen printing; '' prints none (the German standard image, a list image of ADR 0042). */
  setCode: string
  /** One of the card's artworks (ADR 0041); null or left out = the standard one. */
  artworkId?: number | null
  /** The rarity key, if the printing has extended art; null or left out = the normal artwork. */
  extendedRarity?: string | null
  /** The card language. */
  locale: AppLocale
  /** The message of an i18n key in the card language, or null when there is none. */
  label: (key: string) => string | null
}

const PENDULUM_FRAMES: readonly CardFrame[] = ['normal', 'effect', 'ritual', 'fusion', 'synchro', 'xyz']
const MONSTER_FRAMES: readonly CardFrame[] = [...PENDULUM_FRAMES, 'link']

const SPELL_TRAP_ICONS = ['continuous', 'counter', 'equip', 'field', 'quick-play', 'ritual']

/** Link markers in the library's numbering: clockwise from the top. */
const LINK_ARROWS = ['Top', 'Top-Right', 'Right', 'Bottom-Right', 'Bottom', 'Bottom-Left', 'Left', 'Top-Left']

/**
 * The words after the monster type on YGOPRODeck's type line. German is
 * Konami's spelling in the card-history repo (see `card-values.ts`).
 */
const TYPE_LINE_KEYS: Record<string, string> = {
  Normal: 'card.kind.normal',
  Effect: 'card.kind.effect',
  Ritual: 'card.kind.ritual',
  Fusion: 'card.kind.fusion',
  Synchro: 'card.kind.synchro',
  // The filter label is "XYZ", the cards print "Xyz".
  Xyz: 'card.typeLine.xyz',
  Pendulum: 'card.kind.pendulum',
  Link: 'card.kind.link',
  Tuner: 'card.typeLine.tuner',
  Flip: 'card.typeLine.flip',
  Gemini: 'card.typeLine.gemini',
  Union: 'card.typeLine.union',
  Spirit: 'card.typeLine.spirit',
  Toon: 'card.typeLine.toon',
}

function linkArrows(card: PrintingCard): number[] {
  return [...new Set(card.linkMarkers)].map(marker => LINK_ARROWS.indexOf(marker) + 1).filter(arrow => arrow > 0)
}

/**
 * Whether the card can be drawn without showing anything wrong. Not: Skill
 * Cards and Tokens (no frame, no stats), a monster without a type line
 * (before the next catalog sync), a card without artwork (the library would
 * draw an empty picture), and a Link Monster whose arrows don't add up to its
 * rating (the library prints the number of arrows).
 */
export function canDrawPrintingCard({ card, images }: PrintingCardSource): boolean {
  const info = cardFrame(card)
  if (!info || images.length === 0) {
    return false
  }
  if (info.frame === 'spell' || info.frame === 'trap') {
    return true
  }
  if (!(info.pendulum ? PENDULUM_FRAMES : MONSTER_FRAMES).includes(info.frame) || !card.typeLine?.length || card.atk === null) {
    return false
  }
  return info.frame === 'link' ? linkArrows(card).length === card.linkval : card.def !== null
}

/**
 * Splits a Pendulum Monster's text at its section headers, in YGOPRODeck's
 * English or the synced German layout. A few English texts repeat both
 * sections inside the second one, so the monster text starts after the last
 * header. Without headers everything is monster text.
 */
export function splitPendulumText(text: string): { pendulumEffect: string, cardText: string } {
  const match = /^\[ (?:Pendulum Effect|Pendeleffekt) \]([\s\S]*?)\[ (?:Monster Effect|Monstereffekt) \](?:[\s\S]*\[ (?:Monster Effect|Monstereffekt) \])?([\s\S]*)$/.exec(text.trim())
  return match
    ? { pendulumEffect: match[1]!.trim(), cardText: match[2]!.trim() }
    : { pendulumEffect: '', cardText: text.trim() }
}

/**
 * Keeps the library from reading `[base(reading)]` as ruby text (it would
 * need a font we don't ship) and `<b>` as bold: an invisible word joiner
 * breaks both patterns.
 */
export function escapeCardMarkup(text: string): string {
  return text.replace(/\)\]/g, ')\u2060]').replace(/<(\/?b>)/g, '<\u2060$1')
}

/** The library's data for one printing, or null when the card can't be drawn. */
export function toPrintingCardData(source: PrintingCardSource, { setCode, artworkId, extendedRarity, locale, label }: PrintingCardOptions): PrintingCardData | null {
  const info = cardFrame(source.card)
  if (!info || !canDrawPrintingCard(source)) {
    return null
  }
  const { card, images } = source
  const { frame, pendulum } = info
  const spellTrap = frame === 'spell' || frame === 'trap' ? frame : null
  const desc = pickCardDesc(card, locale) ?? ''
  const text = pendulum ? splitPendulumText(desc) : { pendulumEffect: '', cardText: desc.trim() }
  const icon = card.race?.toLowerCase() ?? ''
  const [monsterType = '', ...typeWords] = card.typeLine ?? []
  const isXyz = frame === 'xyz'
  const password = String(card.id).padStart(8, '0')
  const cardLayout = spellTrap ?? (pendulum ? 'pendulum' : 'monster')
  const extended = extendedRarity ? extendedBorder(setCode, extendedRarity) : undefined

  return {
    language: 'en',
    labelLocale: locale,
    spellTrapLabel: spellTrap ? label(cardValueKey('type', card.type)) ?? card.type : '',
    cardLayout,
    name: escapeCardMarkup(pickCardName(card, locale)),
    attribute: card.attribute?.toLowerCase() ?? '',
    spellTrapIcon: spellTrap && SPELL_TRAP_ICONS.includes(icon) ? icon : '',
    // Served by our own site; without a pick the primary one (ADR 0025).
    artwork: artworkUrl((images.find(image => image.id === artworkId) ?? images[0]!).id),
    monsterFrame: spellTrap || pendulum ? '' : frame,
    pendulumFrame: pendulum ? `${frame}-pendulum` : '',
    level: isXyz ? 0 : card.level ?? 0,
    rank: isXyz ? card.level ?? 0 : 0,
    pendulumScale: card.scale ?? 0,
    pendulumEffect: escapeCardMarkup(text.pendulumEffect),
    monsterTypeLine: spellTrap
      ? ''
      : [
          label(cardValueKey('race', monsterType)) ?? monsterType,
          ...typeWords.map(word => (TYPE_LINE_KEYS[word] && label(TYPE_LINE_KEYS[word])) ?? word),
        ].join('/'),
    // -1 is "?" in the catalog and in the library.
    atk: card.atk ?? 0,
    def: card.def ?? 0,
    linkArrows: linkArrows(card),
    // YGOPRODeck wraps some flavour texts in ''…''; the library sets them in italics.
    cardText: escapeCardMarkup(text.cardText.replace(/^''([\s\S]*)''$/, '$1')),
    cardNumber: setCode,
    // YGOPRODeck's placeholder ids are longer than a printed passcode. A Grand
    // Master Rare has its serial number there (extended-drawing.ts).
    password: extended !== 'hieroglyphs' && password.length === 8 ? password : '',
    roundCorners: false,
    renderScale: 0.5,
    // Not `undefined`: without the key, the cache keys of all other drawings stay.
    ...extended && { extended },
  }
}

/** cyrb53, a small non-cryptographic 53-bit string hash. */
export function hash(text: string): string {
  let h1 = 0xDEADBEEF
  let h2 = 0x41C6CE57
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/**
 * The browser cache key of a drawn printing. The hash covers everything that
 * is drawn, so a corrected card text gets a new entry on its own.
 */
export function renderCacheKey(cardId: number, data: PrintingCardData): string {
  return `/_printing-card/${cardId}/${data.labelLocale}/${encodeURIComponent(data.cardNumber)}?h=${hash(JSON.stringify(data))}`
}
