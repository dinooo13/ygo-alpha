// Extended art (ADR 0046): which printings have it, with which border, and how
// the list is read from Yugipedia. What it looks like needs a human eye.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isRarityKey } from '~~/shared/rarity'
import EXTENDED_ART from '~/utils/printing-card/extended-art.json'
import { extendedArtOf, extendedBorder } from '~/utils/printing-card/extended-art'
import { TEXT_BOX } from '~/utils/printing-card/extended-drawing'
import { GLYPH_BORDER, hieroglyphPath } from '~/utils/printing-card/hieroglyphs'
import { CARD_HEIGHT, CARD_WIDTH } from '~/utils/printing-card/size'
import { extendedPrintings, extendedSets } from '../../scripts/fetch-extended-art.mjs'

describe('which printings have extended art', () => {
  it.each([
    ['always, where only that version exists', 'RA05-EN141', 'ur', 'always'],
    ['a choice, where the same set code and rarity has both', 'MAMS-EN001', 'ur', 'choice'],
    ['always on the Starlight Rare of the same card', 'MAMS-EN001', 'str', 'always'],
    ['always on a Grand Master Rare, also in a set the list doesn\'t know', 'NEW1-EN001', 'gmr', 'always'],
    ['not in another rarity', 'RA05-EN141', 'scr', null],
    ['not on another card of the set', 'RA05-EN001', 'ur', null],
    ['not without a set code', null, 'gmr', null],
    ['not without a rarity', 'RA05-EN141', null, null],
  ])('%s', (_name, setCode, rarity, expected) => {
    expect(extendedArtOf(setCode, rarity)).toBe(expected)
  })

  it('the list has English set codes and known rarities', () => {
    const entries = Object.entries(EXTENDED_ART)
    expect(entries.length).toBeGreaterThan(80)
    for (const [setCode, rarities] of entries) {
      expect(setCode).toMatch(/^[A-Z\d]+-EN\d+$/)
      expect(rarities.length).toBeGreaterThan(0)
      expect(rarities.every(rarity => isRarityKey(rarity.replace(/\?$/, ''))), setCode).toBe(true)
    }
  })
})

describe('the drawing', () => {
  it.each([
    ['plain on an Ultra Rare', 'MAMS-EN001', 'ur', 'plain'],
    ['a rainbow on Starlight Rares since Chaos Origins', 'MAMS-EN001', 'str', 'rainbow'],
    ['plain on the Starlight Rares before', 'RA05-EN141', 'str', 'plain'],
    ['plain on the Starlight Rares before', 'BLGG-EN141', 'str', 'plain'],
    ['hieroglyphs on a Grand Master Rare', 'MAMS-EN001', 'gmr', 'hieroglyphs'],
  ])('the border is %s (%s)', (_name, setCode, rarity, expected) => {
    expect(extendedBorder(setCode, rarity)).toBe(expected)
  })

  it('the foil is fainter where the text box is', () => {
    const css = readFileSync('app/assets/css/card-effect.css', 'utf8')
    const tops = [...css.matchAll(/--fx-text-top: ([\d.]+)%/g)].map(match => Number(match[1]))
    const boxes = [TEXT_BOX.monster, TEXT_BOX.pendulum].map(([, top]) => top / CARD_HEIGHT * 100)
    expect(tops).toHaveLength(2)
    tops.forEach((top, i) => expect(Math.abs(top - boxes[i]!)).toBeLessThan(0.6))
  })
})

describe('the hieroglyphs', () => {
  it('are the same every time, and stay in the border', () => {
    const path = hieroglyphPath()
    expect(hieroglyphPath()).toBe(path)
    expect(path).not.toContain('NaN')
    // Every line and curve starts at an `M`: none starts inside the card.
    const starts = [...path.matchAll(/M(-?[\d.]+) (-?[\d.]+)/g)].map(match => match.slice(1).map(Number) as [number, number])
    expect(starts.length).toBeGreaterThan(300)
    const inBorder = (value: number, size: number) => value >= 0 && value <= size && (value <= GLYPH_BORDER || value >= size - GLYPH_BORDER)
    expect(starts.filter(([x, y]) => !inBorder(x, CARD_WIDTH) && !inBorder(y, CARD_HEIGHT))).toEqual([])
  })
})

describe('reading Yugipedia', () => {
  it('the TCG sets are in the last column of the table, each once', () => {
    const page = `{| class="wikitable"\n! Name\n|-\n| \n* "[[A]]"\n| ''[[OCG Set]]''\n| ''[[Rarity Collection 5]]''<br>''[[Chaos Origins|CORI]]''\n|-\n| \n* "[[B]]"\n|\n| ''[[Rarity Collection 5]]''\n|}`
    expect(extendedSets(page)).toEqual(['Rarity Collection 5', 'Chaos Origins'])
  })

  it('takes the marked lines, with the rarities of the list where a line has none, and leaves out Grand Master Rares', () => {
    const list = [
      '{{Set list|region=EN|rarities=Ultra Rare',
      'TEST-EN001; Both',
      'TEST-EN002; Normal only; Ultra Rare, Secret Rare',
      '}}',
      '{{Set list|region=EN|rarities=Ultra Rare, Starlight Rare',
      'TEST-EN001; Both; // description::(extended art)',
      'TEST-EN003; Extended only; // description::(extended art)',
      'TEST-EN004; Grand Master; Grand Master Rare // description::(extended art)',
      '}}',
    ].join('\n')
    expect(extendedPrintings(list)).toEqual({ 'TEST-EN001': ['ur?', 'str'], 'TEST-EN003': ['ur', 'str'] })
  })

  it('stops at a rarity that has no look yet', () => {
    expect(() => extendedPrintings('{{Set list|rarities=Secret Rare\nTEST-EN001; Card; // (extended art)\n}}')).toThrow('Secret Rare')
  })
})
