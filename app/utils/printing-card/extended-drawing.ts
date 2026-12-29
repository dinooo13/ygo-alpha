// Puts a card with extended art together (ADR 0046) from two drawings of the
// library, the whole card and only its lettering, and the artwork. The owner
// approved these numbers next to real cards: compare any change with some.

import { cardGeometry, grandMasterPath, grandMasterStars, NUMBER_FIELD } from '~/utils/card-effect/geometry'
import type { PrintingCardData } from './data'
import type { ExtendedBorder } from './extended-art'
import { GLYPH_BORDER, GLYPH_STROKE, hieroglyphPath } from './hieroglyphs'
import { CARD_HEIGHT, CARD_WIDTH } from './size'

type Box = readonly [x: number, y: number, width: number, height: number]

const CARD: Box = [0, 0, CARD_WIDTH, CARD_HEIGHT]
/** The name and the attribute; the stars are below. */
const NAME: Box = [0, 0, CARD_WIDTH, 210]
/** The set code is below this. */
const CODE_TOP = 1400
/** Round dark and round light letters. */
const [GLOW, SHADE] = ['rgb(255 255 255 / 0.75)', 'rgb(0 0 0 / 0.8)']

/** Where the text is, over the artwork. The CSS has less foil there. */
export const TEXT_BOX = {
  monster: [72, 1510, 1250, 410],
  pendulum: [72, 1262, 1250, 658],
} as const satisfies Record<string, Box>
const TEXT_BOX_OPACITY = 0.58

/** The same for every card: from the upper border to right below the text box. */
const ARTWORK = { top: 35, height: 1920, fadeIn: 170, fadeOut: 130 }

const RAINBOW_WIDTH = 48
const RAINBOW = ['#f7b6c8', '#f9dca6', '#d6efb0', '#a9e6dc', '#a9c8f5', '#cdb6f3', '#f7b6c8', '#f9dca6', '#a9e6dc']

/** Grand Master Rare: the metal of name, stars and lines. The effect lets it shine. */
export const GRAND_MASTER_SILVER = '#dde6ec'
const BLACK = '#0b0b0d'
/**
 * `---/100` in the thin, round digits of the printed cards, over the whole
 * `NUMBER_FIELD`. We don't know a copy's own number.
 */
const SERIAL_NUMBER = `M61 1398h14M85.5 1398h14M109 1398h14M128.5 1413L139.5 1382M150 1387L157.5 1382V1413${zero(169.5)}${zero(195.5)}`

function zero(x: number): string {
  return `M${x} 1391.5a8.75 9.5 0 0 1 17.5 0v12a8.75 9.5 0 0 1 -17.5 0Z`
}

export interface ExtendedParts {
  /** The card as always. */
  plain: HTMLCanvasElement
  /** The same without frame and artwork. */
  lettering: HTMLCanvasElement
  artwork: HTMLImageElement
  data: PrintingCardData
  border: ExtendedBorder
}

/** Calls `draw` on the canvas in the card's own units, whatever its size. */
function paint(canvas: HTMLCanvasElement, draw: (context: CanvasRenderingContext2D, scale: number) => void) {
  const context = canvas.getContext('2d')!
  const scale = canvas.width / CARD_WIDTH
  context.save()
  context.setTransform(scale, 0, 0, scale, 0, 0)
  draw(context, scale)
  context.restore()
}

/** The same part of a whole-card canvas. */
function copy(context: CanvasRenderingContext2D, from: HTMLCanvasElement, [x, y, width, height]: Box) {
  const scale = from.width / CARD_WIDTH
  context.drawImage(from, x * scale, y * scale, width * scale, height * scale, x, y, width, height)
}

function rim(width: number): Path2D {
  const path = new Path2D()
  path.rect(...CARD)
  path.rect(width, width, CARD_WIDTH - 2 * width, CARD_HEIGHT - 2 * width)
  return path
}

function paintRainbow(context: CanvasRenderingContext2D, opacity: number) {
  const colours = context.createLinearGradient(0, 0, CARD_WIDTH, CARD_HEIGHT)
  RAINBOW.forEach((colour, i) => colours.addColorStop(i / (RAINBOW.length - 1), colour))
  context.globalAlpha = opacity
  context.fillStyle = colours
  context.fill(rim(RAINBOW_WIDTH), 'evenodd')
  context.globalAlpha = 1
}

/** The artwork over frame and border; both show at its soft upper and lower end. */
function paintArtwork(canvas: HTMLCanvasElement, { artwork }: ExtendedParts) {
  paint(canvas, (context) => {
    // A few Pendulum artworks are taller than wide; they still have to fill the width.
    const scaled = Math.max(ARTWORK.height / artwork.naturalHeight, CARD_WIDTH / artwork.naturalWidth)
    const width = scaled * artwork.naturalWidth
    const height = scaled * artwork.naturalHeight
    context.imageSmoothingQuality = 'high'
    context.drawImage(artwork, (CARD_WIDTH - width) / 2, ARTWORK.top, width, height)

    context.globalCompositeOperation = 'destination-out'
    // The upper edge of the name bar stays visible.
    const appearing = context.createLinearGradient(0, ARTWORK.top, 0, ARTWORK.top + ARTWORK.fadeIn)
    appearing.addColorStop(0, '#000')
    appearing.addColorStop(1, 'rgb(0 0 0 / 0)')
    context.fillStyle = appearing
    context.fillRect(0, 0, CARD_WIDTH, ARTWORK.top + ARTWORK.fadeIn)

    // It ends right below the text box.
    const end = ARTWORK.top + ARTWORK.height
    const fading = context.createLinearGradient(0, end - ARTWORK.fadeOut, 0, end)
    // Slow at both ends, or the end shows as an edge.
    for (const [at, gone] of [[0, 0], [0.25, 0.16], [0.5, 0.5], [0.75, 0.84], [1, 1]] as const) {
      fading.addColorStop(at, `rgb(0 0 0 / ${gone})`)
    }
    context.fillStyle = fading
    context.fillRect(0, end - ARTWORK.fadeOut, CARD_WIDTH, CARD_HEIGHT)
  })
}

/** Name, stars and set code are on the picture now: a soft glow round the letters keeps them readable. */
function paintLettering(context: CanvasRenderingContext2D, scale: number, { lettering, data, border }: ExtendedParts, text: Box) {
  const isXyz = data.monsterFrame === 'xyz'
  const lightName = isXyz || data.monsterFrame === 'link' || data.pendulumFrame === 'xyz-pendulum'
    || data.cardLayout === 'spell' || data.cardLayout === 'trap' || border === 'hieroglyphs'
  context.save()
  context.beginPath()
  context.rect(0, 0, CARD_WIDTH, text[1] - 10)
  context.clip()
  context.shadowBlur = 14 * scale
  for (let i = 0; i < 2; i++) {
    context.shadowColor = lightName ? SHADE : GLOW
    copy(context, lettering, NAME)
    context.shadowColor = GLOW
    copy(context, lettering, [0, NAME[3], CARD_WIDTH, CODE_TOP - NAME[3]])
    context.shadowColor = isXyz ? SHADE : GLOW
    copy(context, lettering, [0, CODE_TOP, CARD_WIDTH, CARD_HEIGHT - CODE_TOP])
  }
  context.restore()
  copy(context, lettering, CARD)
}

/** What a Grand Master Rare has on top: silver frame and stars, and its serial number. */
function paintGrandMaster(context: CanvasRenderingContext2D, data: PrintingCardData) {
  context.save()
  context.fillStyle = GRAND_MASTER_SILVER
  context.scale(CARD_WIDTH / 1000, CARD_WIDTH / 1000)
  const geometry = cardGeometry(data)
  context.fill(new Path2D(grandMasterPath(geometry)), 'evenodd')
  // Stamped: light from the upper left, a shadow at the lower right.
  context.lineWidth = 2.2
  for (const [colour, shift] of [['rgb(25 10 5 / 0.9)', 1.5], ['#fff', -0.8]] as const) {
    context.save()
    context.translate(shift, shift)
    context.strokeStyle = colour
    context.stroke(new Path2D(grandMasterStars(geometry)))
    context.restore()
  }
  context.fill(new Path2D(grandMasterStars(geometry)), 'evenodd')
  context.fillStyle = BLACK
  context.fill(new Path2D(NUMBER_FIELD))
  context.lineCap = context.lineJoin = 'round'
  context.lineWidth = 2.5
  context.strokeStyle = '#8f7648'
  context.stroke(new Path2D(SERIAL_NUMBER))
  context.restore()
}

/** Draws the card with extended art onto `plain`. */
export function composeExtendedArt(parts: ExtendedParts) {
  const { plain, data, border } = parts
  const text = data.cardLayout === 'pendulum' ? TEXT_BOX.pendulum : TEXT_BOX.monster
  const [picture, box] = [document.createElement('canvas'), document.createElement('canvas')]
  try {
    for (const canvas of [picture, box]) {
      canvas.width = plain.width
      canvas.height = plain.height
    }
    paintArtwork(picture, parts)
    paint(box, context => copy(context, plain, text))
    paint(plain, (context, scale) => {
      if (border === 'rainbow') {
        paintRainbow(context, 0.9)
      }
      copy(context, picture, CARD)
      if (border === 'rainbow') {
        paintRainbow(context, 0.38)
      }
      context.globalAlpha = TEXT_BOX_OPACITY
      copy(context, box, text)
      context.globalAlpha = 1
      if (border === 'hieroglyphs') {
        context.fillStyle = BLACK
        context.fill(rim(GLYPH_BORDER), 'evenodd')
        context.lineWidth = GLYPH_STROKE
        context.strokeStyle = GRAND_MASTER_SILVER
        context.stroke(new Path2D(hieroglyphPath()))
        context.lineWidth = 3
        context.strokeRect(GLYPH_BORDER, GLYPH_BORDER, CARD_WIDTH - 2 * GLYPH_BORDER, CARD_HEIGHT - 2 * GLYPH_BORDER)
      }
      paintLettering(context, scale, parts, text)
      if (border === 'hieroglyphs') {
        paintGrandMaster(context, data)
      }
    })
  }
  finally {
    picture.width = picture.height = box.width = box.height = 0
  }
}
