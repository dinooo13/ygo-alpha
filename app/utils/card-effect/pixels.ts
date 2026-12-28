// The pictures an effect computes from the drawn card (ADR 0045), as plain
// arithmetic on pixels: Safari's canvas has no `filter`. Each takes `pause`,
// which it awaits every few rows, so that the page stays responsive.

import { ARTWORK_WINDOW } from './geometry'
import type { CardGeometry } from './geometry'
import { seeded } from './patterns'

/** RGBA, four bytes per pixel, like `ImageData`. */
export interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}

export type Pause = () => void | Promise<void>

const ROWS_BETWEEN_PAUSES = 16

async function eachRow(from: number, to: number, pause: Pause, work: (y: number) => void) {
  for (let y = from; y < to; y++) {
    if (y % ROWS_BETWEEN_PAUSES === 0) {
      await pause()
    }
    work(y)
  }
}

function pixels(width: number, height: number): Pixels {
  return { data: new Uint8ClampedArray(width * height * 4), width, height }
}

/** A Gaussian blur; the edge goes on outside. */
export async function blur(values: Float32Array, width: number, height: number, sigma: number, pause: Pause): Promise<Float32Array> {
  const reach = Math.ceil(sigma * 2.5)
  const weights = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)))
  const sum = weights.reduce((total, weight) => total + weight, 0)
  const kernel = Float32Array.from(weights, weight => weight / sum)
  const across = new Float32Array(values.length)
  const blurred = new Float32Array(values.length)
  const padded = new Float32Array(width + 2 * reach)
  await eachRow(0, height, pause, (y) => {
    const row = y * width
    padded.set(values.subarray(row, row + width), reach)
    padded.fill(values[row]!, 0, reach)
    padded.fill(values[row + width - 1]!, width + reach)
    for (let x = 0; x < width; x++) {
      let value = 0
      for (let k = 0; k < kernel.length; k++) {
        value += padded[x + k]! * kernel[k]!
      }
      across[row + x] = value
    }
  })
  await eachRow(0, height, pause, (y) => {
    for (let k = -reach; k <= reach; k++) {
      const from = Math.min(height - 1, Math.max(0, y + k)) * width
      const weight = kernel[k + reach]!
      for (let x = 0; x < width; x++) {
        blurred[y * width + x]! += across[from + x]! * weight
      }
    }
  })
  return blurred
}

/**
 * The mask for the letters of the name, from the drawn letters: with firm edges,
 * and a pixel wider, so that no rim of the black or white letters below shows.
 * On the white Synchro frame that dark rim stays: silver on white needs it.
 */
export async function lettersMask({ data, width, height }: Pixels, keepRim: boolean, pause: Pause): Promise<Pixels> {
  const firm = new Uint8ClampedArray(width * height)
  for (let i = 0; i < firm.length; i++) {
    firm[i] = (data[i * 4 + 3]! - 38) * 2.5
  }
  const mask = pixels(width, height)
  mask.data.fill(255)
  const reach = keepRim ? 0 : 1
  await eachRow(0, height, pause, (y) => {
    for (let x = 0; x < width; x++) {
      let alpha = 0
      for (let j = Math.max(0, y - reach); j <= Math.min(height - 1, y + reach); j++) {
        for (let i = Math.max(0, x - reach); i <= Math.min(width - 1, x + reach); i++) {
          alpha = Math.max(alpha, firm[j * width + i]!)
        }
      }
      mask.data[(y * width + x) * 4 + 3] = alpha
    }
  })
  return mask
}

/** The stamp of the name: a light upper left edge and a dark lower right one, from the letters' mask. */
export async function stamp({ data, width, height }: Pixels, pause: Pause): Promise<Pixels> {
  const alpha = new Float32Array(width * height)
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = data[i * 4 + 3]! / 255
  }
  const sharp = await blur(alpha, width, height, 0.9, pause)
  const soft = await blur(alpha, width, height, 2.2, pause)
  const stamped = pixels(width, height)
  const paint = (at: number, red: number, green: number, blue: number, opacity: number) => {
    stamped.data[at] = red
    stamped.data[at + 1] = green
    stamped.data[at + 2] = blue
    stamped.data[at + 3] = opacity * 255
  }
  await eachRow(2, height - 2, pause, (y) => {
    for (let x = 2; x < width - 2; x++) {
      const at = y * width + x
      const slope = (sharp[at + width + 1]! - sharp[at - width - 1]!) * 0.95
        + (soft[at + 2 * width + 2]! - soft[at - 2 * width - 2]!) * 0.5
      if (slope > 0) {
        paint(at * 4, 255, 255, 255, Math.min(1, slope * 1.1) * (sharp[at]! > 0.35 ? 1 : 0.25))
      }
      else if (slope < 0) {
        paint(at * 4, 30, 20, 12, Math.min(1, -slope * 1.15) * (sharp[at]! > 0.2 ? 0.85 : 0.6))
      }
    }
  })
  return stamped
}

/** The parts of an Ultimate Rare that are engraved, each in its own way. */
const PLAIN = 0
const ARTWORK = 1
const FRAME = 2
const EDGE = 3
const SPOT = 4

/** Which part each pixel belongs to. */
export function engravedParts({ pendulum, spots }: CardGeometry, width: number, height: number): Uint8Array {
  const { left, top, width: across, height: down } = ARTWORK_WINDOW[pendulum ? 'pendulum' : 'monster']
  const [x1, x2] = [left / 100 * width, (left + across) / 100 * width]
  const [y1, y2] = [top / 100 * height, (top + down) / 100 * height]
  const frame = 0.02 * width
  // The Pendulum effect begins right below the artwork.
  const below = pendulum ? 0 : frame
  const edge = 0.03 * width
  const parts = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x > x1 && x < x2 && y > y1 && y < y2) {
        parts[y * width + x] = ARTWORK
      }
      else if (x > x1 - frame && x < x2 + frame && y > y1 - frame && y < y2 + below) {
        parts[y * width + x] = FRAME
      }
      else if (x < edge || y < edge || x > width - edge || y > height - edge) {
        parts[y * width + x] = EDGE
      }
      else if (y < 0.25 * width && spots.some(spot => (x - spot.x * width) ** 2 + (y - spot.y * width) ** 2 < (spot.r * width) ** 2)) {
        parts[y * width + x] = SPOT
      }
    }
  }
  return parts
}

/** The width the engraving is computed at; its grooves are some pixels wide. */
export const ENGRAVING_WIDTH = 760

/**
 * The engraving of an Ultimate Rare, from the picture of the card: its relief
 * (grey, for `hard-light`) and where that catches the light (a mask).
 */
export async function engrave({ data, width, height }: Pixels, geometry: CardGeometry, pause: Pause): Promise<{ relief: Pixels, glint: Pixels }> {
  const random = seeded(4711)
  const brightness = new Float32Array(width * height)
  await eachRow(0, height, pause, (y) => {
    for (let at = y * width; at < (y + 1) * width; at++) {
      brightness[at] = (data[at * 4]! * 0.3 + data[at * 4 + 1]! * 0.59 + data[at * 4 + 2]! * 0.11) / 255
    }
  })
  const fine = await blur(brightness, width, height, 1, pause)
  const soft = await blur(brightness, width, height, 6, pause)
  await pause()
  const parts = engravedParts(geometry, width, height)

  // Grooves that follow the shapes of the artwork, and grain.
  const depth = new Float32Array(width * height)
  await eachRow(0, height, pause, (y) => {
    for (let at = y * width; at < (y + 1) * width; at++) {
      switch (parts[at]) {
        case ARTWORK:
          depth[at] = 4.2 * fine[at]! + 0.13 * Math.cos((y + 30 * soft[at]!) * 2 * Math.PI / 3.6) + 0.42 * random()
          break
        case FRAME:
          depth[at] = 0.9 * random()
          break
        case EDGE:
          depth[at] = 0.45 * random()
          break
        case SPOT:
          depth[at] = 4.4 * fine[at]!
      }
    }
  })

  const relief = pixels(width, height)
  const glint = pixels(width, height)
  // Changes nothing in `hard-light`.
  relief.data.fill(128)
  glint.data.fill(255)
  await eachRow(0, height, pause, (y) => {
    for (let x = 0; x < width; x++) {
      const at = y * width + x
      const part = parts[at]!
      relief.data[at * 4 + 3] = 255
      glint.data[at * 4 + 3] = 0
      if (part === PLAIN || x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        continue
      }
      let light = 0.5
      // Not across the border of a part.
      if (parts[at - width - 1] === part && parts[at + width + 1] === part) {
        light += (part === EDGE ? 0.28 : 0.42)
          * ((depth[at + 1]! - depth[at - 1]!) * 0.6 + (depth[at + width]! - depth[at - width]!))
      }
      light = Math.max(0.08, Math.min(0.95, light))
      relief.data[at * 4] = relief.data[at * 4 + 1] = relief.data[at * 4 + 2] = light * 255
      const shine = Math.min(1, (part === FRAME ? 0.3 : 0) + Math.max(0, (light - 0.58) * 2.6))
      glint.data[at * 4 + 3] = shine * (part === EDGE ? 0.4 : 1) * 255
    }
  })
  return { relief, glint }
}
