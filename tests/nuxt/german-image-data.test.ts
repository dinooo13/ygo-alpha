// What `pnpm images:german` draws for a card, and when an image is outdated
// (ADR 0042).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { germanImage, labelsFrom } from '~/utils/printing-card/german-image'
import type { GermanImageCard } from '~~/shared/german-image'

const label = labelsFrom(JSON.parse(readFileSync('i18n/locales/de/card.json', 'utf8')) as object)

const card: GermanImageCard['card'] = {
  id: 46986414,
  name: 'Dark Magician',
  nameDe: 'Dunkler Magier',
  type: 'Normal Monster',
  frameType: 'normal',
  desc: 'The ultimate wizard.',
  descDe: 'Der ultimative Hexer.',
  race: 'Spellcaster',
  attribute: 'DARK',
  atk: 2500,
  def: 2100,
  level: 7,
  linkval: null,
  scale: null,
  linkMarkers: null,
  typeLine: ['Spellcaster', 'Normal'],
}
const images = [46986414, 46986420].map(id => ({ id, key: null, stored: false, artworkStored: true }))
const imageOf = (changes: Partial<typeof card> = {}, artworkId = 46986414) => germanImage({ card: { ...card, ...changes }, images }, artworkId, label)

describe('germanImage', () => {
  it('draws the card in German, without a set code', () => {
    expect(imageOf()?.data).toMatchObject({
      name: 'Dunkler Magier',
      cardText: 'Der ultimative Hexer.',
      monsterTypeLine: 'Hexer/Normal',
      labelLocale: 'de',
      cardNumber: '',
      artwork: '/api/catalog/artwork/46986414',
    })
    expect(imageOf({ type: 'Spell Card', frameType: 'spell', race: 'Continuous' })?.data.spellTrapLabel).toBe('Zauberkarte')
  })

  it('has a new key when anything drawn on it changes, and only then', () => {
    const { key } = imageOf()!
    expect(key).toMatch(/^1-[\da-z]+$/)
    expect(imageOf()?.key).toBe(key)
    // The English text is not on the card.
    expect(imageOf({ name: 'Dark Magician!', desc: 'New text.' })?.key).toBe(key)

    const changed = [imageOf({ nameDe: 'Der Dunkle Magier' }), imageOf({ descDe: 'Neu.' }), imageOf({ atk: 2600 }), imageOf({ level: 8 }),
      imageOf({ typeLine: ['Spellcaster', 'Effect'] }), imageOf({}, 46986420)].map(image => image!.key)
    expect(new Set([key, ...changed]).size).toBe(changed.length + 1)
  })

  it('leaves out cards without German data and cards that can\'t be drawn', () => {
    expect(imageOf({ nameDe: null, descDe: null })).toBeNull()
    expect(imageOf({ type: 'Token', frameType: 'token' })).toBeNull()
    expect(imageOf({ type: 'Skill Card', frameType: 'skill' })).toBeNull()
    expect(imageOf({ typeLine: null })).toBeNull()
  })
})

describe('labelsFrom', () => {
  it('finds words, and nothing for an unknown key or a group of them', () => {
    expect(label('card.kind.effect')).toBe('Effekt')
    expect(label('card.kind')).toBeNull()
    expect(label('card.value.race.nobody')).toBeNull()
    expect(label('nothing.at.all')).toBeNull()
  })
})
