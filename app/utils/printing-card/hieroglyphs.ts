// The border of a Grand Master Rare (ADR 0046): line drawings of our own, not a
// copy of the printed ones. The drawing strokes them, and the rarity effect
// uses the same lines as a mask, so both have to come from here.

import { seeded } from '~/utils/card-effect/patterns'
import { CARD_HEIGHT, CARD_WIDTH } from './size'

/** How wide the black border is, on the 1394 px wide card. */
export const GLYPH_BORDER = 46
export const GLYPH_STROKE = 2.3

type Mark = ReadonlyArray<readonly [command: 'M' | 'L' | 'Q', ...numbers: number[]]>

/** Parts of signs, each about 30×30. As on the card, hardly one is a whole sign. */
const MARKS: readonly Mark[] = [
  // Reed
  [['M', 13, 30], ['L', 13, 6], ['Q', 14, -2, 20, 5], ['Q', 21, 13, 13, 18]],
  // Half an eye with its tail
  [['M', 1, 13], ['Q', 14, 0, 27, 12], ['M', 5, 14], ['Q', 14, 21, 22, 14], ['M', 11, 18], ['L', 7, 30], ['M', 17, 18], ['Q', 19, 28, 28, 25]],
  // Loop over a cross line
  [['M', 15, 30], ['L', 15, 15], ['M', 5, 17], ['L', 24, 15], ['M', 15, 15], ['Q', 5, 5, 13, 1], ['Q', 24, 1, 15, 15]],
  // Water
  [['M', 0, 9], ['L', 5, 4], ['L', 10, 10], ['L', 15, 4], ['L', 21, 10], ['L', 26, 5], ['L', 30, 9]],
  // Bird: back, tail and legs
  [['M', 2, 8], ['L', 8, 4], ['Q', 14, 2, 15, 10], ['L', 28, 24], ['M', 8, 8], ['Q', 7, 19, 17, 20], ['M', 14, 20], ['L', 12, 30], ['M', 19, 21], ['L', 20, 30], ['L', 25, 30]],
  // Snake
  [['M', 0, 25], ['Q', 5, 15, 11, 22], ['Q', 17, 30, 20, 19], ['L', 24, 5], ['L', 30, 3]],
  // Crook and flail
  [['M', 9, 30], ['L', 12, 8], ['Q', 14, 0, 20, 5], ['M', 20, 30], ['L', 24, 3], ['M', 24, 3], ['L', 30, 13]],
  // House, open
  [['M', 3, 28], ['L', 3, 5], ['L', 25, 6], ['L', 25, 20], ['M', 14, 13], ['L', 14, 28]],
  // Seated figure
  [['M', 12, 2], ['Q', 19, 1, 17, 8], ['Q', 11, 10, 12, 2], ['M', 14, 9], ['L', 10, 21], ['L', 21, 19], ['L', 22, 30], ['M', 13, 13], ['L', 26, 8], ['M', 10, 21], ['L', 4, 30]],
  // Standing figure
  [['M', 15, 0], ['L', 14, 14], ['L', 7, 30], ['M', 14, 14], ['L', 22, 30], ['M', 14, 6], ['L', 4, 13], ['M', 14, 6], ['L', 25, 11]],
  // Beetle legs
  [['M', 14, 3], ['Q', 24, 12, 15, 27], ['Q', 6, 14, 14, 3], ['M', 19, 9], ['L', 28, 3], ['M', 19, 19], ['L', 29, 24], ['M', 10, 18], ['L', 2, 25]],
  // Sickle
  [['M', 3, 4], ['Q', 26, 0, 25, 20], ['L', 18, 29], ['M', 9, 12], ['L', 17, 17]],
  // Rows of strokes
  [['M', 4, 7], ['L', 10, 6], ['M', 16, 7], ['L', 25, 6], ['M', 5, 15], ['L', 14, 14], ['M', 20, 15], ['L', 23, 15], ['M', 3, 23], ['L', 24, 22]],
  [['M', 5, 3], ['L', 5, 14], ['M', 12, 4], ['L', 11, 13], ['M', 19, 3], ['L', 19, 14], ['M', 3, 22], ['Q', 14, 14, 26, 22], ['Q', 15, 29, 3, 22]],
  // Slashes
  [['M', 3, 29], ['L', 14, 2], ['L', 17, 27], ['L', 27, 5]],
  [['M', 6, 2], ['L', 22, 12], ['L', 7, 19], ['L', 24, 29]],
]

const fixed = (value: number) => +value.toFixed(1)
const clamp = (value: number, from: number, to: number) => Math.min(to, Math.max(from, value))

interface Cell { x: number, y: number, width: number, height: number }

/** All lines of the border as the `d` of one path, on a card of 1394×2031. */
export function hieroglyphPath(): string {
  const random = seeded(460001)
  const between = (from: number, to: number) => from + random() * (to - from)
  let last = -1
  let path = ''

  /** One mark in the cell: stretched, tilted, sometimes mirrored, and cut off where it runs out of it. */
  function mark({ x, y, width, height }: Cell) {
    // Never the same one twice in a row.
    last = (last + 1 + Math.floor(random() * (MARKS.length - 1))) % MARKS.length
    const across = width / 30 * between(0.8, 1.35) * (random() < 0.45 ? -1 : 1)
    const down = height / 30 * between(0.85, 1.35) * (random() < 0.2 ? -1 : 1)
    const tilt = between(-0.22, 0.22)
    const [left, top] = [x + width * between(0.38, 0.62), y + height * between(0.4, 0.6)]
    for (const [command, ...numbers] of MARKS[last]!) {
      path += command
      for (let i = 0; i < numbers.length; i += 2) {
        const [dx, dy] = [(numbers[i]! - 15) * across, (numbers[i + 1]! - 15) * down]
        path += `${i ? ' ' : ''}${fixed(clamp(left + dx - dy * tilt, x, x + width))} ${fixed(clamp(top + dy + dx * tilt, y, y + height))}`
      }
    }
  }

  /** Dashes and dots that belong to nothing. */
  function strokes({ x, y, width, height }: Cell) {
    for (let n = Math.floor(random() * 3); n > 0; n--) {
      const [left, top] = [x + random() * width, y + random() * height]
      path += `M${fixed(left)} ${fixed(top)}L${fixed(clamp(left + between(-9, 9), x, x + width))} ${fixed(clamp(top + between(2, 11), y, y + height))}`
    }
  }

  const depth = GLYPH_BORDER - 6
  for (const top of [3, CARD_HEIGHT - GLYPH_BORDER + 3]) {
    for (let x = 3; x < CARD_WIDTH - 12;) {
      const width = Math.min(between(32, 62), CARD_WIDTH - 3 - x)
      mark({ x: x + 3, y: top, width: width - 5, height: depth })
      strokes({ x: x + 3, y: top, width: width - 5, height: depth })
      x += width
      // Most cells above and below end with a line, not always a whole one.
      if (random() < 0.9) {
        path += `M${fixed(x)} ${fixed(top + (random() < 0.12 ? between(4, 16) : 0))}V${fixed(top + depth - (random() < 0.12 ? between(4, 16) : 0))}`
      }
    }
  }
  for (const left of [3, CARD_WIDTH - GLYPH_BORDER + 3]) {
    for (let y = GLYPH_BORDER + 2; y < CARD_HEIGHT - GLYPH_BORDER - 14;) {
      const height = Math.min(between(20, 62), CARD_HEIGHT - GLYPH_BORDER - 2 - y)
      mark({ x: left, y: y + 2, width: depth, height: height - 4 })
      strokes({ x: left, y: y + 2, width: depth, height: height - 4 })
      y += height
    }
  }
  return path
}
