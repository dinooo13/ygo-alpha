// Where things are on the drawn card (ADR 0045), from the layout of the drawing
// library, which is 1394×2031.

import type { PrintingCardData } from '~/utils/printing-card/data'
import { GLYPH_STROKE, hieroglyphPath } from '~/utils/printing-card/hieroglyphs'
import { CARD_WIDTH } from '~/utils/printing-card/size'

/** A circle, in card widths. */
export interface Spot { x: number, y: number, r: number }

export interface CardGeometry {
  pendulum: boolean
  /** The attribute (or the Spell or Trap icon) and the stars. */
  spots: Spot[]
}

const STAR_RADIUS = 0.0316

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
      ...Array.from({ length: count }, (_, i) => ({ x: rank ? first + i * 0.066 : 1 - first - i * 0.066, y: 0.2088, r: STAR_RADIUS })),
    ],
  }
}

const ringPath = (left: number, top: number, right: number, bottom: number, width: number) =>
  `M${left} ${top}H${right}V${bottom}H${left}ZM${left + width} ${top + width}V${bottom - width}H${right - width}V${top + width}Z`
const ring = (...sides: Parameters<typeof ringPath>) => `<path fill-rule="evenodd" d="${ringPath(...sides)}"/>`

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

/** The stamped stars of a Grand Master Rare, each with a rim round its circle, and the rim of the attribute. As `grandMasterPath`. */
export function grandMasterStars({ spots }: CardGeometry): string {
  const at = (value: number) => (value * 1000).toFixed(1)
  const circle = (x: number, y: number, r: number) =>
    `M${at(x + r)} ${at(y)}A${at(r)} ${at(r)} 0 1 0 ${at(x - r)} ${at(y)}A${at(r)} ${at(r)} 0 1 0 ${at(x + r)} ${at(y)}Z`
  return spots.map(({ x, y, r }) => {
    if (r !== STAR_RADIUS) {
      // Open at the top, where the attribute's word is.
      const inner = r - 0.0036
      const [side, up] = [Math.sin(0.9), Math.cos(0.9)]
      return `M${at(x + r * side)} ${at(y - r * up)}A${at(r)} ${at(r)} 0 1 1 ${at(x - r * side)} ${at(y - r * up)}`
        + `L${at(x - inner * side)} ${at(y - inner * up)}A${at(inner)} ${at(inner)} 0 1 0 ${at(x + inner * side)} ${at(y - inner * up)}Z`
    }
    const rim = circle(x, y, r) + circle(x, y, r - 0.0036)
    const points = Array.from({ length: 10 }, (_, i) => {
      const angle = (i / 5 - 0.5) * Math.PI
      const reach = r * 0.74 * (i % 2 ? 0.42 : 1)
      return `${at(x + reach * Math.cos(angle))} ${at(y + reach * Math.sin(angle))}`
    })
    return `${rim}M${points.join('L')}Z`
  }).join('')
}

/**
 * The silver frame of the text box of a Grand Master Rare. The `d` of a path,
 * in thousandths of the card's width.
 */
export function grandMasterPath({ pendulum }: CardGeometry): string {
  return pendulum
    // Pendulum effect and text in one frame, with lines between them and beside the scales.
    ? `${ringPath(52, 903, 948, 1385, 11)}M63 1073V1082H937V1073ZM138 914V1073H147V914ZM853 914V1073H862V914Z`
    : ringPath(57, 1077, 943, 1383, 13)
}

/** The black field for the serial number, in the corner of the text box. As `grandMasterPath`. */
export const NUMBER_FIELD = 'M33 1371H239.6L262.6 1424H33Z'

/** The same as a mask, with the hieroglyphs of the border: everything that shines like metal. */
export function grandMasterSvg(geometry: CardGeometry): string {
  return overCard(`<mask id="a"><path fill="#fff" d="M0 0H1000V1458H0Z"/><path d="${NUMBER_FIELD}"/></mask>`
    + `<path mask="url(#a)" fill-rule="evenodd" d="${grandMasterPath(geometry)}${grandMasterStars(geometry)}"/>`
    + `<g transform="scale(${1000 / CARD_WIDTH})"><path fill="none" stroke="#000" stroke-width="${GLYPH_STROKE}" d="${hieroglyphPath()}"/></g>`)
}
