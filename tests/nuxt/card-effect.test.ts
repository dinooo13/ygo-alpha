// The look of a rarity on a drawn card (ADR 0045): which rarity gets which, and
// what is computed for it. When it shows: card-printing-image.test.ts.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RARITIES } from '~~/shared/rarity'
import { ARTWORK_WINDOW, cardGeometry, grandMasterSvg, sparkleSvg } from '~/utils/card-effect/geometry'
import { bubblesSvg, dotTiles, mosaicSvg, splintersSvg, starsSvg } from '~/utils/card-effect/patterns'
import { prepareCardEffect } from '~/utils/card-effect/pictures'
import { blur, engrave, engravedParts, lettersMask, stamp } from '~/utils/card-effect/pixels'
import type { Pixels } from '~/utils/card-effect/pixels'
import { rarityEffect } from '~/utils/card-effect/rarity-effect'
import type { PrintingCardData } from '~/utils/printing-card/data'

const css = readFileSync('app/assets/css/card-effect.css', 'utf8')

describe('which look a rarity gets', () => {
  it('leaves only the plain rarities without one', () => {
    expect(RARITIES.filter(({ key }) => rarityEffect(key) === null).map(({ key }) => key))
      .toEqual(['c', 'nr', 'sp', 'ssp', 'npr', 'kcc'])
    expect([null, undefined, '', 'New', 'toString'].map(rarityEffect)).toEqual([null, null, null, null, null])
  })

  it.each([
    ['r', null, 'silver'],
    ['sr', 'smooth', null],
    ['ur', 'smooth', 'gold'],
    ['utr', 'ultimate', 'gold'],
    ['gr', 'ghost', 'silver'],
    ['ggr', 'ghost', 'gold'],
    ['scr', 'secret', 'rainbow'],
    ['pscr', 'prismatic', 'rainbow'],
    ['plscr', 'platinum', 'rainbow'],
    ['qcscr', 'quarter', 'gold'],
    ['str', 'starlight', 'rainbow'],
    ['gmr', 'grandMaster', 'silver'],
    ['cr', 'collector', 'silver'],
    ['gur', 'gold', 'gold'],
    ['sfr', 'starfoil', null],
    ['dnpr', 'duelTerminal', null],
    ['dupr', 'duelTerminal', 'gold'],
  ])('%s', (key, foil, name) => {
    expect(rarityEffect(key)).toEqual({ foil, name })
  })

  it('has a style for every foil and every name', () => {
    for (const { key } of RARITIES) {
      const { foil = null, name = null } = rarityEffect(key) ?? {}
      // An Ultimate Rare has layers of its own.
      expect(foil === null || foil === 'ultimate' || css.includes(`[data-foil="${foil}"]`), key).toBe(true)
      expect(name === null || css.includes(`[data-name="${name}"]`), key).toBe(true)
    }
  })
})

describe('where things are on the card', () => {
  const monster = { cardLayout: 'monster', monsterFrame: 'effect', attribute: 'dark', level: 0, rank: 0 } as const
  const stars = (card: Partial<Parameters<typeof cardGeometry>[0]>) =>
    cardGeometry({ ...monster, ...card }).spots.filter(({ r }) => r < 0.04).map(({ x }) => +x.toFixed(3))

  it('stars from the right, ranks from the left', () => {
    expect(stars({ level: 3 })).toEqual([0.863, 0.797, 0.731])
    expect(stars({ level: 12 }).at(-1)).toBe(0.137)
    expect(stars({ monsterFrame: 'xyz', rank: 2 })).toEqual([0.137, 0.203])
    // Thirteen begin closer to the edge.
    expect(stars({ monsterFrame: 'xyz', rank: 13 }).at(0)).toBe(0.104)
    expect(stars({ monsterFrame: 'xyz', rank: 13 }).at(-1)).toBe(0.896)
  })

  it('no stars on a Link Monster, a Spell and a Trap, which have an icon', () => {
    expect(cardGeometry({ ...monster, monsterFrame: 'link', level: 3 }).spots).toHaveLength(1)
    expect(cardGeometry({ ...monster, cardLayout: 'spell', monsterFrame: '', attribute: '', level: 1 }).spots).toHaveLength(1)
    expect(cardGeometry({ ...monster, attribute: '' }).spots).toEqual([])
  })

  it('a circle for each in the mask of the sparkling parts', () => {
    expect(sparkleSvg(cardGeometry({ ...monster, level: 4 })).match(/<circle /g)).toHaveLength(5)
  })

  it('the silver of a Grand Master Rare: a rim and a star for each star, only a rim for the attribute', () => {
    const shapes = (card: Partial<Parameters<typeof cardGeometry>[0]>) => grandMasterSvg(cardGeometry({ ...monster, ...card })).match(/Z/g)!.length
    // Two circles and a star.
    expect(shapes({ level: 4 }) - shapes({ level: 0 })).toBe(12)
    expect(shapes({}) - shapes({ attribute: '' })).toBe(1)
    expect(grandMasterSvg(cardGeometry({ ...monster, cardLayout: 'pendulum' }))).not.toBe(grandMasterSvg(cardGeometry(monster)))
  })

  it('the artwork window is the same in the CSS', () => {
    const windows = [...css.matchAll(/--fx-left: ([\d.]+)%;\s+--fx-top: ([\d.]+)%;\s+--fx-width: ([\d.]+)%;\s+--fx-height: ([\d.]+)%;/g)]
      .map(match => match.slice(1).map(Number))
      // Extended art has the whole card.
      .filter(([left]) => left! > 0)
    expect(windows).toEqual([ARTWORK_WINDOW.monster, ARTWORK_WINDOW.pendulum].map(({ left, top, width, height }) => [left, top, width, height]))
  })
})

describe('the patterns', () => {
  it.each([['stars', starsSvg, 'polygon', 36], ['splinters', splintersSvg, 'polygon', 72], ['bubbles', bubblesSvg, 'circle', 361]] as const)(
    '%s are the same every time', (_name, draw, shape, count) => {
      expect(draw().match(new RegExp(`<${shape} `, 'g'))).toHaveLength(count)
      expect(draw()).toBe(draw())
      expect(draw()).not.toContain('NaN')
    })

  it('the rectangles go on at the opposite edge', () => {
    expect(mosaicSvg()).toMatch(/<rect x="-\d/)
  })

  it('64 × 64 dots, some of which sparkle', () => {
    const { light, dark, sparks } = dotTiles()
    expect([light.length, dark.length, sparks.length]).toEqual([4096, 4096, 4096])
    expect(light.every((value, index) => value >= 0.1 && value <= 1 && dark[index] === 1 - value)).toBe(true)
    const share = sparks.filter(value => value > 0).length / 4096
    expect(share).toBeGreaterThan(0.1)
    expect(share).toBeLessThan(0.35)
  })
})

describe('the pictures', () => {
  const pause = () => {}
  /** A picture whose pixels are set by `at`. */
  function picture(width: number, height: number, at: (x: number, y: number) => [number, number, number, number]): Pixels {
    const data = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        data.set(at(x, y), (y * width + x) * 4)
      }
    }
    return { data, width, height }
  }
  const pixel = ({ data, width }: Pixels, x: number, y: number) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)]
  // A block from 10 to 19 on nothing.
  const letter = picture(30, 30, (x, y) => [255, 255, 255, x >= 10 && x < 20 && y >= 10 && y < 20 ? 255 : 0])

  it('a blur keeps an even area even, up to its edge', async () => {
    const blurred = await blur(new Float32Array(100).fill(0.5), 10, 10, 2, pause)
    expect(blurred.every(value => Math.abs(value - 0.5) < 1e-5)).toBe(true)
  })

  it('the letters are a pixel wider than drawn, except on a Synchro Monster', async () => {
    const alpha = (mask: Pixels, x: number) => pixel(mask, x, 15)[3]
    const wide = await lettersMask(letter, false, pause)
    expect([alpha(wide, 8), alpha(wide, 9), alpha(wide, 15), alpha(wide, 20), alpha(wide, 21)]).toEqual([0, 255, 255, 255, 0])
    const exact = await lettersMask(letter, true, pause)
    expect([alpha(exact, 9), alpha(exact, 10), alpha(exact, 20)]).toEqual([0, 255, 0])
  })

  it('the stamp is light at the upper left and dark at the lower right, and empty elsewhere', async () => {
    const stamped = await stamp(letter, pause)
    const [light, dark] = [pixel(stamped, 10, 10), pixel(stamped, 19, 19)]
    expect(light.slice(0, 3)).toEqual([255, 255, 255])
    expect(light[3]).toBeGreaterThan(100)
    expect(dark.slice(0, 3)).toEqual([30, 20, 12])
    expect(dark[3]).toBeGreaterThan(100)
    expect(pixel(stamped, 3, 26)[3]).toBe(0)
  })

  it('engraves the artwork, its frame, the edge, the stars and the attribute, and nothing of the text', async () => {
    const [width, height] = [200, 292]
    const geometry = cardGeometry({ cardLayout: 'monster', monsterFrame: 'effect', attribute: 'dark', level: 1, rank: 0 })
    const parts = engravedParts(geometry, width, height)
    const part = (x: number, y: number) => parts[Math.round(y * height) * width + Math.round(x * width)]
    expect([part(0.5, 0.4), part(0.11, 0.4), part(0.01, 0.5), part(0.863, 0.143), part(0.88, 0.08)]).toEqual([1, 2, 3, 4, 4])
    expect([part(0.5, 0.85), part(0.4, 0.06), part(0.5, 0.143)]).toEqual([0, 0, 0])
    const pendulum = engravedParts({ ...geometry, pendulum: true }, width, height)
    expect(pendulum[Math.round(0.68 * height) * width + 100]).toBe(0)

    const stripes = picture(width, height, x => [x % 8 < 4 ? 255 : 0, 0, 0, 255])
    const { relief, glint } = await engrave(stripes, geometry, pause)
    expect(pixel(relief, 100, 250)).toEqual([128, 128, 128, 255])
    expect(pixel(glint, 100, 250)[3]).toBe(0)
    const row = Array.from({ length: 40 }, (_, i) => pixel(relief, 80 + i, 100)[0]!)
    expect(Math.max(...row) - Math.min(...row)).toBeGreaterThan(80)
  })
})

describe('a request that is no longer wanted', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('starts nothing big, even when it aborts while the cache is read', async () => {
    const decode = vi.fn()
    vi.stubGlobal('createImageBitmap', decode)
    const request = { key: 'stale', data: { cardLayout: 'monster' } as PrintingCardData, effect: { foil: 'ultimate', name: null } as const, drawing: new Blob() }
    const controller = new AbortController()
    const prepared = prepareCardEffect(request, controller.signal)
    controller.abort()

    await expect(prepared).rejects.toThrow()
    await expect(prepareCardEffect(request, controller.signal)).rejects.toThrow()
    expect(decode).not.toHaveBeenCalled()
  })
})
