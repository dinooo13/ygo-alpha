// Where things are on the drawn card (ADR 0045), from the layout of the drawing
// library, which is 1394×2031.

import type { PrintingCardData } from '~/utils/printing-card/data'

/** A circle, in card widths. */
export interface Spot { x: number, y: number, r: number }

export interface CardGeometry {
  pendulum: boolean
  /** The attribute (or the Spell or Trap icon) and the stars. */
  spots: Spot[]
}

/** The artwork window, in percent of the card. The CSS has the same numbers. */
export const ARTWORK_WINDOW = {
  monster: { left: 12.2, top: 18.46, width: 75.6, height: 51.9 },
  pendulum: { left: 6.75, top: 17.95, width: 86.4, height: 44.4 },
} as const

type DrawnCard = Pick<PrintingCardData, 'cardLayout' | 'monsterFrame' | 'attribute' | 'level' | 'rank'>

export function cardGeometry({ cardLayout, monsterFrame, attribute, level, rank }: DrawnCard): CardGeometry {
  const spellTrap = cardLayout === 'spell' || cardLayout === 'trap'
  const count = spellTrap || monsterFrame === 'link' ? 0 : rank || level
  // Thirteen start closer to the edge.
  const first = count < 13 ? 0.137 : 0.104
  return {
    pendulum: cardLayout === 'pendulum',
    spots: [
      ...(spellTrap || attribute ? [{ x: 0.88, y: 0.116, r: 0.047 }] : []),
      // Levels from the right, ranks from the left.
      ...Array.from({ length: count }, (_, i) => ({ x: rank ? first + i * 0.066 : 1 - first - i * 0.066, y: 0.2088, r: 0.0316 })),
    ],
  }
}

const ring = (left: number, top: number, right: number, bottom: number, width: number) =>
  `<path fill-rule="evenodd" d="M${left} ${top}H${right}V${bottom}H${left}ZM${left + width} ${top + width}V${bottom - width}H${right - width}V${top + width}Z"/>`

const ARTWORK_FRAME = ring(102, 248, 898, 1045, 21)
const TEXT_BOX = ring(55, 1075, 945, 1385, 21)
// The artwork, the Pendulum effect and the text share one frame.
const PENDULUM_FRAME = `${ring(52, 250, 948, 1385, 11)}<path d="M60 905h880v8H60zM60 1068h880v8H60z"/>`

const overCard = (shapes: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1458" preserveAspectRatio="none">${shapes}</svg>`

/** The frame of the artwork, which is gold on a Gold Rare. An SVG for a mask. */
export function artworkFrameSvg({ pendulum }: CardGeometry): string {
  return overCard(pendulum ? PENDULUM_FRAME : ARTWORK_FRAME)
}

/** What sparkles on a Platinum and a Prismatic Secret Rare: frames, stars and attribute. */
export function sparkleSvg({ pendulum, spots }: CardGeometry): string {
  const at = (value: number) => +(value * 1000).toFixed(1)
  const circles = spots.map(({ x, y, r }) => `<circle cx="${at(x)}" cy="${at(y)}" r="${at(r)}"/>`)
  return overCard((pendulum ? PENDULUM_FRAME : ARTWORK_FRAME + TEXT_BOX) + circles.join(''))
}
