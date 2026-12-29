import { describe, expect, it } from 'vitest'
import { cardmarketCardUrl, cardmarketSlug, cardmarketWantsText } from '../../shared/cardmarket'

// Expected slugs are Cardmarket's own card-page URLs (#185).
const SLUGS: Array<[string, string]> = [
  ['Magician\'s Rod', 'Magicians-Rod'],
  ['Ash Blossom & Joyous Spring', 'Ash-Blossom-Joyous-Spring'],
  ['Number 39: Utopia', 'Number-39-Utopia'],
  ['Fire Formation - Tenki', 'Fire-Formation-Tenki'],
  ['Nibiru, the Primal Being', 'Nibiru-the-Primal-Being'],
  ['D.D. Crow', 'DD-Crow'],
  ['D/D/D Doom King Armageddon', 'DDD-Doom-King-Armageddon'],
  ['Darkfire Soldier #1', 'Darkfire-Soldier-1'],
  ['Danger!? Jackalope?', 'Danger-Jackalope'],
  ['Therion "King" Regulus', 'Therion-King-Regulus'],
  ['Dark Infant @Ignister', 'Dark-Infant-Ignister'],
  ['Evil★Twin Ki-sikil', 'EvilTwin-Ki-sikil'],
  ['Doll Monster Miss Mädchen', 'Doll-Monster-Miss-Maedchen'],
  ['Blue-Eyes White Dragon', 'Blue-Eyes-White-Dragon'],
]

describe('cardmarketSlug', () => {
  it.each(SLUGS)('%s → %s', (name, slug) => {
    expect(cardmarketSlug(name)).toBe(slug)
  })

  it.each(['Kuwagata α', 'Foo\u00A0Bar ½', 'Crystal Beast Ruby Carbuncle Ω', 'Café -- Noir'])(
    'keeps only ASCII letters, digits and single hyphens in %s',
    (name) => {
      expect(cardmarketSlug(name)).toMatch(/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/)
    },
  )

  it('is empty when nothing is left', () => {
    expect(cardmarketSlug('???')).toBe('')
  })
})

describe('cardmarketCardUrl', () => {
  it('links the card page in the interface language', () => {
    expect(cardmarketCardUrl('Dark Magician', 'de')).toBe('https://www.cardmarket.com/de/YuGiOh/Cards/Dark-Magician')
    expect(cardmarketCardUrl('Dark Magician', 'en')).toBe('https://www.cardmarket.com/en/YuGiOh/Cards/Dark-Magician')
  })

  it('falls back to Cardmarket\'s search when the name has no slug', () => {
    expect(cardmarketCardUrl('???', 'de')).toBe('https://www.cardmarket.com/de/YuGiOh/Products/Search?searchString=%3F%3F%3F')
  })
})

describe('cardmarketWantsText (#241)', () => {
  it('writes one "<quantity> <name>" per line, the name as the catalog has it', () => {
    expect(cardmarketWantsText([
      { quantity: 3, name: 'Black Chaos' },
      { quantity: 1, name: 'Black Luster Soldier - Soldier of Light and Darkness' },
      { quantity: 2, name: 'Number 39: Utopia' },
    ])).toBe('3 Black Chaos\n1 Black Luster Soldier - Soldier of Light and Darkness\n2 Number 39: Utopia')
  })

  it('is empty without wants', () => {
    expect(cardmarketWantsText([])).toBe('')
  })
})
