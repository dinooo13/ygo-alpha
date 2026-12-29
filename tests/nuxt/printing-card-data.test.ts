// The mapping from a catalog card to the drawing library's data (ADR 0038).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { canDrawPrintingCard, escapeCardMarkup, renderCacheKey, splitPendulumText, toPrintingCardData } from '~/utils/printing-card/data'
import type { PrintingCardSource } from '~/utils/printing-card/data'
import type { AppLocale } from '~~/shared/locale'
import {
  CATALOG_FIXTURE_ALIAS_ARTWORK_ID,
  CATALOG_FIXTURE_CARDS,
  CATALOG_FIXTURE_IDS as ID,
  CATALOG_FIXTURE_IMAGES,
  CATALOG_FIXTURE_TRANSLATIONS,
} from '../../server/db/fixtures/catalog-fixture'

type Card = PrintingCardSource['card']

/** The detail payload of a fixture card, with some fields replaced. */
function source(id: number, overrides: Partial<Card> = {}): PrintingCardSource {
  const row = CATALOG_FIXTURE_CARDS.find(card => card.id === id)!
  const translation = CATALOG_FIXTURE_TRANSLATIONS.find(item => item.cardId === id)
  return {
    card: { ...row, nameDe: translation?.name ?? null, descDe: translation?.desc ?? null, ...overrides } as Card,
    images: CATALOG_FIXTURE_IMAGES.filter(image => image.id === id) as PrintingCardSource['images'],
  }
}

function labels(locale: AppLocale) {
  const messages = JSON.parse(readFileSync(`i18n/locales/${locale}/card.json`, 'utf8')) as object
  return (key: string) => {
    const message = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages)
    return typeof message === 'string' ? message : null
  }
}

function draw(card: PrintingCardSource, locale: AppLocale = 'de', setCode = 'TEST-EN001') {
  return toPrintingCardData(card, { setCode, locale, label: labels(locale) })
}

describe('toPrintingCardData', () => {
  it('maps a Normal Monster in German', () => {
    expect(draw(source(ID.darkMagician), 'de', 'LOB-005')).toEqual({
      language: 'en',
      labelLocale: 'de',
      spellTrapLabel: '',
      cardLayout: 'monster',
      name: 'Dunkler Magier',
      attribute: 'dark',
      spellTrapIcon: '',
      artwork: '/api/catalog/artwork/46986414',
      monsterFrame: 'normal',
      pendulumFrame: '',
      level: 7,
      rank: 0,
      pendulumScale: 0,
      pendulumEffect: '',
      monsterTypeLine: 'Hexer/Normal',
      atk: 2500,
      def: 2100,
      linkArrows: [],
      cardText: 'Der ultimative Hexer im Hinblick auf Angriff und Verteidigung.',
      cardNumber: 'LOB-005',
      password: '46986414',
      roundCorners: false,
      renderScale: 0.5,
    })
  })

  it('extended art is part of the drawing, and nothing is added without it', () => {
    const extended = (extendedRarity: string | null, id: number = ID.darkMagician) =>
      toPrintingCardData(source(id), { setCode: 'MAMS-EN001', extendedRarity, locale: 'en', label: labels('en') })!
    expect(extended(null)).not.toHaveProperty('extended')
    expect(extended('ur')).toMatchObject({ extended: 'plain', password: '46986414' })
    expect(extended('str', ID.oddEyesPendulumDragon)).toMatchObject({ extended: 'rainbow' })
    // A serial number we don't know takes the place of the passcode.
    expect(extended('gmr')).toMatchObject({ extended: 'hieroglyphs', password: '' })
    expect(new Set([null, 'ur', 'str', 'gmr'].map(rarity => renderCacheKey(1, extended(rarity)))).size).toBe(4)
  })

  it('maps it in English, without the quotes YGOPRODeck puts around the flavour text', () => {
    expect(draw(source(ID.darkMagician), 'en')).toMatchObject({
      labelLocale: 'en',
      name: 'Dark Magician',
      monsterTypeLine: 'Spellcaster/Normal',
      cardText: 'The ultimate wizard in terms of attack and defense.',
    })
  })

  it.each([
    ['effect', ID.kuriboh, { monsterFrame: 'effect', level: 1, monsterTypeLine: 'Unterweltler/Effekt' }],
    ['fusion', ID.blueEyesUltimateDragon, { monsterFrame: 'fusion', level: 12, monsterTypeLine: 'Drache/Fusion' }],
    ['synchro', ID.stardustDragon, { monsterFrame: 'synchro', level: 8, monsterTypeLine: 'Drache/Synchro/Effekt' }],
    ['tuner', ID.effectVeiler, { monsterFrame: 'effect', atk: 0, def: 0, password: '97268402', monsterTypeLine: 'Hexer/Empfänger/Effekt' }],
    ['Xyz, with a rank instead of a level', ID.utopia, { monsterFrame: 'xyz', level: 0, rank: 4, monsterTypeLine: 'Krieger/Xyz/Effekt' }],
    ['Link, with arrows clockwise from the top', ID.decodeTalker, { monsterFrame: 'link', level: 0, linkArrows: [1, 6, 4], password: '01861629', monsterTypeLine: 'Cyberse/Link/Effekt' }],
    ['"?" ATK/DEF', ID.tenThousandDragon, { atk: -1, def: -1, password: '00010000' }],
  ])('maps a monster: %s', (_, id, expected) => {
    expect(draw(source(id))).toMatchObject({ cardLayout: 'monster', ...expected })
  })

  it.each([
    [['Fairy', 'Ritual', 'Effect'], 'Fee/Ritual/Effekt'],
    [['Insect', 'Flip', 'Effect'], 'Insekt/Flipp/Effekt'],
    [['Warrior', 'Gemini', 'Effect'], 'Krieger/Zwilling/Effekt'],
    [['Machine', 'Union', 'Effect'], 'Maschine/Union/Effekt'],
    [['Beast-Warrior', 'Spirit', 'Effect'], 'Ungeheuer-Krieger/Spirit/Effekt'],
    [['Winged Beast', 'Toon', 'Effect'], 'Geflügeltes Ungeheuer/Toon/Effekt'],
    [['Dragon', 'Maximum'], 'Drache/Maximum'],
  ])('translates the type line %j', (typeLine, expected) => {
    expect(draw(source(ID.kuriboh, { typeLine }))?.monsterTypeLine).toBe(expected)
  })

  it('keeps level 0 and Rank 0', () => {
    expect(draw(source(ID.stardustDragon, { level: 0 }))?.level).toBe(0)
    expect(draw(source(ID.utopia, { level: 0 }))?.rank).toBe(0)
  })

  it.each(['de', 'en'] as const)('maps a Pendulum Monster (%s)', (locale) => {
    const data = draw(source(ID.oddEyesPendulumDragon), locale)
    expect(data).toMatchObject({ cardLayout: 'pendulum', monsterFrame: '', pendulumFrame: 'effect-pendulum', pendulumScale: 4, level: 7 })
    expect(data?.pendulumEffect).toMatch(locale === 'de' ? /^Du kannst den Kampfschaden.*verwenden\.$/ : /^You can reduce.*per turn\.$/)
    expect(data?.cardText).toMatch(locale === 'de' ? /^Falls diese Karte.*zufügt\.$/ : /^If this card battles.*doubled\.$/)
  })

  it.each([
    ['Normal', ''],
    ['Continuous', 'continuous'],
    ['Equip', 'equip'],
    ['Field', 'field'],
    ['Quick-Play', 'quick-play'],
    ['Ritual', 'ritual'],
    ['', ''],
  ])('maps a %s Spell to its icon', (race, spellTrapIcon) => {
    expect(draw(source(ID.potOfGreed, { race }))).toMatchObject({
      cardLayout: 'spell', spellTrapLabel: 'Zauberkarte', spellTrapIcon, attribute: '', monsterFrame: '', monsterTypeLine: '',
    })
  })

  it('maps a Trap', () => {
    expect(draw(source(ID.mirrorForce, { race: 'Counter' }))).toMatchObject({ cardLayout: 'trap', spellTrapLabel: 'Fallenkarte', spellTrapIcon: 'counter' })
    expect(draw(source(ID.mirrorForce), 'en')).toMatchObject({ spellTrapLabel: 'Trap Card' })
  })

  it('falls back to the English name and text without German data', () => {
    expect(draw(source(ID.raigeki))).toMatchObject({ name: 'Raigeki', cardText: 'Destroy all monsters your opponent controls.', spellTrapLabel: 'Zauberkarte' })
  })

  it('leaves out the passcode of a placeholder id', () => {
    expect(draw({ ...source(ID.kuriboh, { id: 101402013 }) })?.password).toBe('')
  })

  it('returns null for a card it can\'t draw', () => {
    expect(draw(source(ID.kuriboh, { typeLine: null }))).toBeNull()
  })
})

describe('canDrawPrintingCard', () => {
  it('draws every active fixture card', () => {
    for (const { id, name } of CATALOG_FIXTURE_CARDS) {
      expect(canDrawPrintingCard(source(id!)), name).toBe(true)
    }
  })

  it.each<[string, PrintingCardSource]>([
    ['a monster without a type line', source(ID.kuriboh, { typeLine: null })],
    ['a monster without ATK', source(ID.kuriboh, { atk: null })],
    ['a monster without DEF', source(ID.kuriboh, { def: null })],
    ['a Skill Card', source(ID.kuriboh, { type: 'Skill Card', frameType: 'skill' })],
    ['a Token', source(ID.kuriboh, { type: 'Token', frameType: 'token' })],
    ['a Link Monster whose arrows don\'t match its rating', source(ID.decodeTalker, { linkval: 4 })],
    ['a Link Monster with an arrow listed twice', source(ID.decodeTalker, { linkMarkers: ['Top', 'Top', 'Bottom-Right'] })],
    ['a Link Monster without arrows', source(ID.decodeTalker, { linkMarkers: null })],
    ['a Link Pendulum Monster', source(ID.oddEyesPendulumDragon, { frameType: 'link_pendulum' })],
    ['a card without artwork', { ...source(ID.kuriboh), images: [] }],
  ])('refuses %s', (_, card) => {
    expect(canDrawPrintingCard(card)).toBe(false)
  })
})

describe('splitPendulumText', () => {
  it('splits at the headers as YGOPRODeck sends them', () => {
    expect(splitPendulumText('[ Pendulum Effect ] \nOne.\r\n● Two.\n\n[ Monster Effect ] \nThree.\r\nFour.'))
      .toEqual({ pendulumEffect: 'One.\r\n● Two.', cardText: 'Three.\r\nFour.' })
  })

  it('drops the sections a few texts repeat', () => {
    expect(splitPendulumText('[ Pendulum Effect ] \nOne.\n\n[ Monster Effect ] \n[ Pendulum Effect ] One.\n[ Monster Effect ] Two.'))
      .toEqual({ pendulumEffect: 'One.', cardText: 'Two.' })
  })

  it('takes a text without headers as monster text', () => {
    expect(splitPendulumText('Ein Drache.')).toEqual({ pendulumEffect: '', cardText: 'Ein Drache.' })
  })
})

describe('escapeCardMarkup', () => {
  it('breaks up ruby and bold markup only', () => {
    expect(escapeCardMarkup('[a(b)] <b>x</b>')).toBe('[a(b)\u2060] <\u2060b>x<\u2060/b>')
    expect(escapeCardMarkup('[ Pendeleffekt ] (Schnelleffekt): 1 < 2')).toBe('[ Pendeleffekt ] (Schnelleffekt): 1 < 2')
  })
})

describe('renderCacheKey', () => {
  const key = (card = source(ID.darkMagician), locale: AppLocale = 'de', setCode = 'LOB-005') =>
    renderCacheKey(card.card.id, draw(card, locale, setCode)!)

  it('is stable for the same card, printing and language', () => {
    expect(key()).toBe(key())
    expect(key()).toMatch(/^\/_printing-card\/46986414\/de\/LOB-005\?h=[0-9a-z]+$/)
  })

  it('changes with the language, the set code and the text', () => {
    const keys = [key(), key(undefined, 'en'), key(undefined, 'de', 'SDY-006'), key(source(ID.darkMagician, { descDe: 'Neuer Text.' }))]
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('changes with the artwork; one that is not the card\'s is the standard one (ADR 0041)', () => {
    const card = source(ID.darkMagician)
    const images = CATALOG_FIXTURE_IMAGES.filter(image => image.cardId === ID.darkMagician) as PrintingCardSource['images']
    const withArtwork = (artworkId?: number | null) => {
      const data = toPrintingCardData({ ...card, images }, { setCode: 'LOB-005', artworkId, locale: 'de', label: labels('de') })!
      return { artwork: data.artwork, key: renderCacheKey(card.card.id, data) }
    }
    expect(withArtwork(CATALOG_FIXTURE_ALIAS_ARTWORK_ID).artwork).toBe('/api/catalog/artwork/46986420')
    expect(withArtwork(CATALOG_FIXTURE_ALIAS_ARTWORK_ID).key).not.toBe(withArtwork().key)
    // The key of a card without a pick is the one from before.
    expect(withArtwork(null)).toEqual({ artwork: '/api/catalog/artwork/46986414', key: key() })
    expect(withArtwork(ID.oddEyesPendulumDragon)).toEqual(withArtwork(null))
  })
})
