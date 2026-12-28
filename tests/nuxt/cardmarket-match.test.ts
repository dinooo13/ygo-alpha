import { describe, expect, it } from 'vitest'
import {
  cardKey,
  matchCardmarketProducts,
  parseSetCode,
  setKey,
  type MatchPrinting,
  type MatchProduct,
  type MatchSealedProduct,
} from '../../server/utils/cardmarket-match'

const names = (prefix: string, count: number) => Array.from({ length: count }, (_, i) =>
  `${prefix} ${i >= 26 ? 'Z' : ''}${String.fromCharCode(65 + i % 26)}`)

/** One set of ours: every card once per rarity, numbered in order. */
function ourSet(setName: string, prefix: string, cards: string[], rarities: Array<string | null> = ['c']): MatchPrinting[] {
  return cards.flatMap((cardName, i) => rarities.map(rarityKey => ({
    cardId: cardIdOf(cardName),
    cardName,
    setName,
    setCode: `${prefix}${String(i + 1).padStart(3, '0')}`,
    rarityKey,
  })))
}

const cardIds = new Map<string, number>()
function cardIdOf(name: string): number {
  cardIds.set(name, cardIds.get(name) ?? cardIds.size + 1)
  return cardIds.get(name)!
}

type Entry = string | [name: string, price: number | null]

/** One Cardmarket expansion; products get ids in the given order. */
function expansion(expansionId: number, firstId: number, entries: Entry[], addedOn = '2019-01-01 00:00:00'): MatchProduct[] {
  return entries.map((entry, i) => {
    const [name, price] = typeof entry === 'string' ? [entry, 1] as const : entry
    return { id: firstId + i, name, expansionId, addedOn, price }
  })
}

async function match(printings: MatchPrinting[], products: MatchProduct[], sealed: MatchSealedProduct[] = []) {
  const { candidates, expansions } = await matchCardmarketProducts(printings, products, sealed)
  return {
    expansions,
    candidates,
    ids: (setCode: string, rarity: string) => candidates
      .filter(candidate => candidate.setCode === setCode && candidate.rarity === rarity)
      .map(candidate => candidate.productId)
      .sort((a, b) => a - b),
  }
}

describe('names', () => {
  it('reads a set name without its packaging', () => {
    expect(setKey('Metal Raiders Booster Box')).toBe(setKey('Metal Raiders'))
    expect(setKey('Structure Deck: Freezing Chains')).not.toBe(setKey('Structure Deck: Mechanized Madness'))
    // The reprint is another set, not a packaging.
    expect(setKey('Metal Raiders (25th Anniversary Edition)')).not.toBe(setKey('Metal Raiders'))
  })

  it('spells cards the same', () => {
    expect(cardKey('Alpha The Magnet Warrior')).toBe(cardKey('α The Magnet Warrior'))
    expect(cardKey('Destiny Draw (Skill Card)')).toBe(cardKey('Destiny Draw'))
  })

  it.each([
    ['LOB-001', { prefix: 'LOB', region: '', number: 1 }],
    ['LOB-E001', { prefix: 'LOB', region: 'E', number: 1 }],
    ['MVP1-ENG01', { prefix: 'MVP1', region: 'ENG', number: 1 }],
  ])('reads the set code %s', (setCode, code) => {
    expect(parseSetCode(setCode)).toEqual(code)
  })
})

describe('which expansion a set is', () => {
  const cards = names('Card', 10)
  const ours = ourSet('Duelist\'s Advance', 'DUAD-EN', cards)

  it('goes by the name of a sealed product, even when a regional rival has the closer list', async () => {
    const western = expansion(1, 100, [...cards.slice(0, 8), ...names('Extra', 6)])
    const rival = expansion(2, 200, cards)
    const { expansions } = await match(ours, [...western, ...rival], [
      { name: 'Duelist\'s Advance Booster Box', expansionId: 1 },
      { name: 'Duelist\'s Advance (Japanese) Booster', expansionId: 2 },
    ])
    expect(expansions.get('Duelist\'s Advance')).toBe(1)
  })

  it('never takes a regional expansion, by its name or by its card list', async () => {
    const named = await match(ours, expansion(2, 200, cards), [{ name: 'Duelist\'s Advance (PMT) Booster', expansionId: 2 }])
    expect(named.expansions.size).toBe(0)
    // Without a telling name: Cardmarket added the regional ones since October 2021.
    const unnamed = await match(ours, expansion(2, 200, cards, '2022-03-01 00:00:00'))
    expect(unnamed.expansions.size).toBe(0)
  })

  it('takes the card list of an older expansion only when none is close behind', async () => {
    const one = expansion(1, 100, cards)
    expect((await match(ours, one)).expansions.get('Duelist\'s Advance')).toBe(1)
    const twin = expansion(2, 200, cards)
    expect((await match(ours, [...one, ...twin])).expansions.size).toBe(0)
  })

  it('joins sets that are one expansion on Cardmarket', async () => {
    const waves = [...ourSet('Tin 2010 Wave 1', 'CT07-EN', cards.slice(0, 5)), ...ourSet('Tin 2010 Wave 2', 'CT07-EN1', cards.slice(5))]
    const { expansions } = await match(waves, expansion(1, 100, cards))
    expect([...expansions.values()]).toEqual([1, 1])
  })

  it('leaves a set without an expansion alone', async () => {
    const { expansions, ids } = await match(ours, expansion(1, 100, names('Other', 10)))
    expect(expansions.size).toBe(0)
    expect(ids('DUAD-EN001', 'c')).toEqual([])
  })
})

describe('which product a printing is', () => {
  const cards = names('Card', 12)
  const sealed = [{ name: 'Test Set Booster', expansionId: 1 }]

  /** Two products per card, in the given order of [cheap, dear]. */
  const pairs = (prices: Array<[number | null, number | null]>) =>
    cards.flatMap((card, i) => prices[Math.min(i, prices.length - 1)]!.map(price => [card, price] as [string, number | null]))

  it('is exact with one product and one rarity', async () => {
    const { ids } = await match(ourSet('Test Set', 'TEST-EN', cards), expansion(1, 100, cards), sealed)
    expect(ids('TEST-EN001', 'c')).toEqual([100])
    expect(ids('TEST-EN012', 'c')).toEqual([111])
  })

  it('stays a range when one rarity has several products (artworks)', async () => {
    const { ids } = await match(ourSet('Test Set', 'TEST-EN', cards), expansion(1, 100, [...cards, 'Card A']), sealed)
    expect(ids('TEST-EN001', 'c')).toEqual([100, 112])
  })

  it('gives the dearer product to the Starlight Rare', async () => {
    const ours = ourSet('Test Set', 'TEST-EN', cards, ['ur', 'str'])
    const { ids } = await match(ours, expansion(1, 100, pairs([[2, 40]])), sealed)
    expect(ids('TEST-EN001', 'ur')).toEqual([100])
    expect(ids('TEST-EN001', 'str')).toEqual([101])
  })

  it('doesn\'t tell rarities apart that cost about the same, or by a small difference', async () => {
    const close = await match(ourSet('Test Set', 'TEST-EN', cards, ['ur', 'str']), expansion(1, 100, pairs([[2, 3]])), sealed)
    expect(close.ids('TEST-EN001', 'ur')).toEqual([100, 101])
    // A Secret Rare can be cheaper than an Ultra Rare, whatever today's prices are.
    const alike = await match(ourSet('Test Set', 'TEST-EN', cards, ['ur', 'scr']), expansion(1, 100, pairs([[2, 40]])), sealed)
    expect(alike.ids('TEST-EN001', 'ur')).toEqual([100, 101])
    expect(alike.ids('TEST-EN001', 'scr')).toEqual([100, 101])
  })

  it('follows the order of the ids that the other cards of the set show', async () => {
    const ours = ourSet('Test Set', 'TEST-EN', cards, ['ur', 'str'])
    // The first card's prices say nothing, one has none; the other ten agree.
    const { ids } = await match(ours, expansion(1, 100, pairs([[2, 2.5], [null, 9], [2, 40]])), sealed)
    expect(ids('TEST-EN001', 'ur')).toEqual([100])
    expect(ids('TEST-EN001', 'str')).toEqual([101])
    expect(ids('TEST-EN002', 'str')).toEqual([103])
  })

  it('doesn\'t guess where the order and the prices contradict each other', async () => {
    // Twelve others are enough: the card has no say about itself.
    const many = names('Card', 13)
    const products = many.flatMap((card, i) => (i === 0 ? [40, 2] : [2, 40]).map(price => [card, price] as [string, number]))
    const { ids } = await match(ourSet('Test Set', 'TEST-EN', many, ['ur', 'str']), expansion(1, 100, products), sealed)
    expect(ids('TEST-EN001', 'ur')).toEqual([100, 101])
    expect(ids('TEST-EN002', 'ur')).toEqual([102])
  })

  it('learns the order for each two rarities on their own (Battle Pack 2)', async () => {
    const commons = names('Common', 12)
    const rares = names('Rare', 12)
    const ours = [...ourSet('Test Set', 'TEST-EN0', commons, ['c', 'msr']), ...ourSet('Test Set', 'TEST-EN1', rares, ['r', 'msr'])]
    const { ids } = await match(ours, [
      ...expansion(1, 100, commons.flatMap((card): Entry[] => [[card, 0.1], [card, 0.5]])),
      // Mosaic first; the first card's prices don't show it.
      ...expansion(1, 200, rares.flatMap((card, i): Entry[] => [[card, i === 0 ? 0.3 : 0.9], [card, 0.2]])),
    ], sealed)
    expect(ids('TEST-EN0001', 'msr')).toEqual([101])
    expect(ids('TEST-EN1001', 'msr')).toEqual([200])
    expect(ids('TEST-EN1001', 'r')).toEqual([201])
  })

  it('gives one product to one of two set codes in different rarities, the one written like the rest', async () => {
    const stray = { ...ourSet('Test Set', 'TEST-EN', ['Card A'])[0]!, setCode: 'TEST46' }
    const { ids } = await match([...ourSet('Test Set', 'TEST-EN', cards, ['ur']), stray], expansion(1, 100, cards), sealed)
    expect(ids('TEST-EN001', 'ur')).toEqual([100])
    expect(ids('TEST46', 'c')).toEqual([])
  })

  it('keeps the products of a set code when another one of the card has none', async () => {
    const numbered = [...cards, 'Card A']
    const ours = ourSet('Test Set', 'TEST-EN', numbered).map(printing => printing.setCode === 'TEST-EN013' ? { ...printing, rarityKey: 'sr' } : printing)
    // Both products of card A stand in front of number 2.
    const { ids } = await match([...ours, { ...ours[0]!, rarityKey: 'ur' }], expansion(1, 100, [['Card A', 9], 'Card B', ['Card A', 1], ...cards.slice(1)]), sealed)
    expect(ids('TEST-EN013', 'sr')).toEqual([])
    expect(ids('TEST-EN001', 'c')).toEqual([102])
    expect(ids('TEST-EN001', 'ur')).toEqual([100])
  })

  it('doesn\'t take a product of the same card for a neighbour', async () => {
    const [first, ...others] = cards
    const ours = ourSet('Test Set', 'TEST-EN', [first!, first!, ...names('Other', 9)])
    const { ids } = await match(ours, expansion(1, 100, [...names('Other', 9), 'Stranger', first!, first!, ...others]), sealed)
    expect(ids('TEST-EN001', 'c')).toEqual([110, 111])
    expect(ids('TEST-EN002', 'c')).toEqual([110, 111])
  })

  it('tells two numbers of one card apart by their neighbours, unless the two disagree', async () => {
    // Card A is number 1 and 13, between B and L of the first round.
    const numbered = [...cards, 'Card A', 'Card M']
    const { ids } = await match(ourSet('Test Set', 'TEST-EN', numbered), expansion(1, 100, numbered), sealed)
    expect(ids('TEST-EN001', 'c')).toEqual([100])
    expect(ids('TEST-EN013', 'c')).toEqual([112])
    // A second round begins right after number 12: is Card A 13 or 1 again?
    const twice = await match(ourSet('Test Set', 'TEST-EN', numbered, ['c', 'ur']), expansion(1, 100, [...cards, ...cards]), sealed)
    expect(twice.ids('TEST-EN013', 'c')).not.toEqual([112])
  })

  it('has nothing for a card with fewer products than rarities', async () => {
    const { ids } = await match(ourSet('Test Set', 'TEST-EN', cards, ['ur', 'str']), expansion(1, 100, cards), sealed)
    expect(ids('TEST-EN001', 'ur')).toEqual([])
    expect(ids('TEST-EN001', '')).toEqual([])
  })

  it('keeps every product for a rarity the catalog doesn\'t name', async () => {
    const { ids } = await match(ourSet('Test Set', 'TEST-EN', cards, [null]), expansion(1, 100, cards), sealed)
    expect(ids('TEST-EN001', '')).toEqual([100])
  })

  it('counts a short print as the common it is', async () => {
    const { ids } = await match(ourSet('Test Set', 'TEST-EN', cards, ['c', 'sp']), expansion(1, 100, cards), sealed)
    expect(ids('TEST-EN001', 'c')).toEqual([100])
  })
})

describe('Rarity Collections', () => {
  const cards = names('Card', 24)
  const rarities = ['sr', 'ur', 'scr', 'plscr', 'qcscr', 'utr', 'cr']
  const collection = (prices: number[], expansionId = 1) => expansion(expansionId, 1000, cards.flatMap(card => prices.map(price => [card, price] as [string, number])))
  const sealed = [{ name: 'Rarity Collection Booster', expansionId: 1 }]

  it('go by the fixed order of the seven products; Ultimate and Collector\'s Rare stay a range of two in a set nobody has looked up', async () => {
    const { ids } = await match(ourSet('Rarity Collection', 'RA01-EN', cards, rarities), collection([0.2, 0.25, 0.5, 1.2, 4.5, 0.8, 0.9]), sealed)
    expect(['sr', 'ur', 'scr', 'plscr', 'qcscr'].map(rarity => ids('RA01-EN002', rarity))).toEqual([[1007], [1008], [1009], [1010], [1011]])
    expect(ids('RA01-EN002', 'utr')).toEqual([1012, 1013])
    expect(ids('RA01-EN002', 'cr')).toEqual([1012, 1013])
  })

  it.each([
    ['RA01', 5404, { cr: [1012], utr: [1013] }],
    ['RA02', 5604, { cr: [1012], utr: [1013] }],
    ['RA03', 5848, { cr: [1012], utr: [1013] }],
    ['RA04', 5989, { cr: [1012], utr: [1013] }],
    ['RA05', 6424, { utr: [1012], cr: [1013] }],
  ])('know the order of Ultimate and Collector\'s Rare in %s', async (code, expansionId, expected) => {
    const { ids } = await match(ourSet('Rarity Collection', `${code}-EN`, cards, rarities), collection([0.2, 0.25, 0.5, 1.2, 4.5, 0.8, 0.9], expansionId), [{ name: 'Rarity Collection Booster', expansionId }])
    expect({ cr: ids(`${code}-EN002`, 'cr'), utr: ids(`${code}-EN002`, 'utr') }).toEqual(expected)
    expect(ids(`${code}-EN002`, 'qcscr')).toEqual([1011])
  })

  it('know it for a card without a Quarter Century Secret Rare, too', async () => {
    const six = rarities.filter(rarity => rarity !== 'qcscr')
    const ours = [...ourSet('Rarity Collection', 'RA03-EN', cards, rarities), ...ourSet('Rarity Collection', 'RA03-EN1', ['Other'], six)]
    const { ids } = await match(ours, [
      ...collection([0.2, 0.25, 0.5, 1.2, 4.5, 0.8, 0.9], 5848),
      ...expansion(5848, 9000, [0.2, 0.25, 0.5, 1.2, 0.8, 0.9].map((price): Entry => ['Other', price])),
    ], [{ name: 'Rarity Collection Booster', expansionId: 5848 }])
    expect(six.map(rarity => ids('RA03-EN1001', rarity))).toEqual([[9000], [9001], [9002], [9003], [9005], [9004]])
  })

  it('leave the last three open where the fifth product of a card isn\'t dearer than the two after it', async () => {
    const products = collection([0.2, 0.25, 0.5, 1.2, 4.5, 0.8, 0.9], 5404)
    const priced = products.map(product => ({ ...product, price: { 1011: 2.81, 1012: 16.71, 1013: 2.67 }[product.id] ?? product.price }))
    const { ids } = await match(ourSet('Rarity Collection', 'RA01-EN', cards, rarities), priced, [{ name: 'Rarity Collection Booster', expansionId: 5404 }])
    for (const rarity of ['qcscr', 'cr', 'utr']) {
      expect(ids('RA01-EN002', rarity)).toEqual([1011, 1012, 1013])
    }
    expect(ids('RA01-EN002', 'plscr')).toEqual([1010])
    expect(ids('RA01-EN003', 'cr')).toEqual([1019])
  })

  it('leave a card alone that has only one of Ultimate and Collector\'s Rare', async () => {
    const six = rarities.filter(rarity => rarity !== 'cr')
    const ours = [...ourSet('Rarity Collection', 'RA01-EN', cards, rarities), ...ourSet('Rarity Collection', 'RA01-EN1', ['Other'], six)]
    const { ids } = await match(ours, [
      ...collection([0.2, 0.25, 0.5, 1.2, 4.5, 0.8, 0.9]),
      ...expansion(1, 9000, six.map((_, i): Entry => ['Other', i + 1])),
    ], sealed)
    expect(ids('RA01-EN1001', 'utr').every(id => id >= 9000 && id <= 9005)).toBe(true)
  })

  it('don\'t when the prices of the set show another order', async () => {
    const { ids } = await match(ourSet('Rarity Collection', 'RA01-EN', cards, rarities), collection([4.5, 0.25, 0.5, 1.2, 0.2, 0.8, 0.9]), sealed)
    expect(ids('RA01-EN002', 'sr').length).toBeGreaterThan(1)
  })
})

describe('reprints and regional prints under old set codes', () => {
  const cards = names('Card', 30)

  it('adds the 25th Anniversary reprint to the codes it shares ("MRD-EN001")', async () => {
    const ours = [
      ...ourSet('Metal Raiders', 'MRD-', cards, ['ur']),
      ...ourSet('Metal Raiders', 'MRD-EN', cards, ['ur']),
      ...ourSet('Metal Raiders (25th Anniversary Edition)', 'MRD-EN', cards.slice(0, 5), ['ur']),
    ]
    const { candidates, expansions, ids } = await match(ours, [
      ...expansion(1, 100, cards),
      ...expansion(2, 500, cards, '2023-04-18 00:00:00'),
    ], [
      { name: 'Metal Raiders Booster', expansionId: 1 },
      { name: 'Metal Raiders (Legendary Collection: 25th Anniversary Edition) Booster', expansionId: 2 },
    ])
    expect(expansions.get('Metal Raiders (25th Anniversary Edition)')).toBe(2)
    expect(ids('MRD-EN001', 'ur')).toEqual([100, 500])
    // The reprint is told apart, for the user to pick one (ADR 0044).
    expect(candidates.filter(({ setCode, rarity }) => setCode === 'MRD-EN001' && rarity === 'ur')).toEqual([
      expect.objectContaining({ productId: 100, addedOn: '2019-01-01', anniversary: false }),
      expect.objectContaining({ productId: 500, addedOn: '2023-04-18', anniversary: true }),
    ])
    // Also where our catalog doesn't list the reprint.
    expect(ids('MRD-EN020', 'ur')).toEqual([119, 519])
    // The North American code is the original only.
    expect(ids('MRD-001', 'ur')).toEqual([100])
  })

  it('knows the products of a region by its exact card list ("LOB-E001")', async () => {
    const european = cards.slice(4)
    const other = names('Late', 5)
    const ours = [
      ...ourSet('Old Set', 'OLD-', [...cards, ...other]),
      ...ourSet('Old Set', 'OLD-E', [...european, 'Only In Europe', ...names('Euro', 4)]),
    ]
    const europeanRun = [...european, 'Only In Europe', ...names('Euro', 4)]
    const { ids } = await match(ours, [
      ...expansion(1, 100, [...cards, ...other]),
      ...expansion(1, 5000, europeanRun),
    ], [{ name: 'Old Set Booster', expansionId: 1 }])
    expect(ids('OLD-E001', 'c')).toEqual([5000])
    expect(ids('OLD-005', 'c')).toEqual([104])
  })
})
