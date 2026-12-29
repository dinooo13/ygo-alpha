// Gets everything together that an effect needs besides its CSS (ADR 0045): the
// tiles of its foil, the mask and the stamp of the name, and the engraving of an
// Ultimate Rare. Loaded only for a rarity with an effect, after the plain card.

import type { PrintingCardData } from '~/utils/printing-card/data'
import { readDrawing, storeDrawing } from '~/utils/printing-card/render-cache'
import { PRINTING_CARD_VERSION } from '~/utils/printing-card/version'
import { artworkFrameSvg, cardGeometry, grandMasterSvg, sparkleSvg } from './geometry'
import { patternTiles } from './patterns'
import type { PatternName } from './patterns'
import { engrave, ENGRAVING_WIDTH, lettersMask, stamp } from './pixels'
import type { Pause, Pixels } from './pixels'
import type { CardFoil, RarityEffect } from './rarity-effect'

/** An effect that is ready to show. */
export interface CardEffect extends RarityEffect {
  pendulum: boolean
  /** The artwork is over the whole card (ADR 0046). */
  extended: boolean
  /** The pictures, as CSS variables with a `url()`. */
  pictures: Record<string, string>
}

export interface CardEffectRequest {
  /** `renderCacheKey` of the drawing. */
  key: string
  data: PrintingCardData
  effect: RarityEffect
  /** The drawn card. */
  drawing: Blob
}

type Blobs = Record<string, Blob>

const PATTERN_OF: Partial<Record<CardFoil, PatternName>> = {
  secret: 'dots',
  platinum: 'dots',
  prismatic: 'dots',
  quarter: 'dots',
  starlight: 'dots',
  grandMaster: 'dots',
  collector: 'grain',
  starfoil: 'stars',
  shatterfoil: 'splinters',
  mosaic: 'mosaic',
  duelTerminal: 'bubbles',
}

/** How long the pixel work may keep the page waiting at a time. */
const SLICE_MS = 8

function slices(signal: AbortSignal): Pause {
  // The first call pauses too: something big came just before.
  let started = -Infinity
  return async () => {
    if (performance.now() - started > SLICE_MS) {
      await new Promise(resolve => setTimeout(resolve))
      signal.throwIfAborted()
      started = performance.now()
    }
  }
}

/** Calls `use` with a canvas and gives its memory back at once; Safari is slow to. */
async function withCanvas<T>(width: number, height: number, use: (canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) => T | Promise<T>): Promise<T> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    return await use(canvas, canvas.getContext('2d', { willReadFrequently: true })!)
  }
  finally {
    canvas.width = canvas.height = 0
  }
}

function encode({ data, width, height }: Pixels, type = 'image/png'): Promise<Blob> {
  return withCanvas(width, height, async (canvas, context) => {
    const image = context.createImageData(width, height)
    image.data.set(data)
    context.putImageData(image, 0, 0)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.9))
    if (!blob) {
      throw new Error('A picture of the effect could not be exported')
    }
    return blob
  })
}

async function drawName({ data }: CardEffectRequest, signal: AbortSignal): Promise<Blobs> {
  const { renderCardName } = await import('~/utils/printing-card/renderer')
  const name = await renderCardName(data, signal)
  const pause = slices(signal)
  const synchro = data.monsterFrame === 'synchro' || data.pendulumFrame === 'synchro-pendulum'
  const letters = await lettersMask(name, synchro, pause)
  const stamped = await stamp(letters, pause)
  const [mask, edges] = await Promise.all([encode(letters), encode(stamped)])
  return { '--fx-letters': mask, '--fx-stamp': edges }
}

async function drawEngraving({ data, drawing }: CardEffectRequest, signal: AbortSignal): Promise<Blobs> {
  const picture = await createImageBitmap(drawing)
  const height = Math.round(ENGRAVING_WIDTH * picture.height / picture.width)
  const card = await withCanvas(ENGRAVING_WIDTH, height, (_canvas, context) => {
    context.drawImage(picture, 0, 0, ENGRAVING_WIDTH, height)
    return context.getImageData(0, 0, ENGRAVING_WIDTH, height)
  }).finally(() => picture.close())
  const { relief, glint } = await engrave(card, cardGeometry(data), slices(signal))
  // The relief has no transparency, so Safari, which can't write WebP, may use JPEG.
  const [grooves, light] = await Promise.all([encode(relief, 'image/webp'), encode(glint, 'image/webp')])
  return { '--fx-relief': grooves.type === 'image/webp' ? grooves : await encode(relief, 'image/jpeg'), '--fx-glint': light }
}

/** From the browser's cache, else made and stored there. */
async function cached(key: string, names: string[], signal: AbortSignal, make: () => Promise<Blobs>): Promise<Blobs> {
  // A new version of the drawing has other letters.
  const keyOf = (name: string) => `${key}&v=${PRINTING_CARD_VERSION}&picture=${name.slice('--fx-'.length)}`
  const known = await Promise.all(names.map(name => readDrawing(keyOf(name), 'effects')))
  if (known.every(blob => blob !== null)) {
    return Object.fromEntries(names.map((name, index) => [name, known[index]!]))
  }
  signal.throwIfAborted()
  const blobs = await make()
  void (async () => {
    for (const name of names) {
      await storeDrawing(keyOf(name), blobs[name]!, 'effects')
    }
  })()
  return blobs
}

function shapes({ effect, data }: CardEffectRequest): Blobs {
  const svg = (source: string) => new Blob([source], { type: 'image/svg+xml' })
  switch (effect.foil) {
    case 'gold':
      return { '--fx-frame': svg(artworkFrameSvg(cardGeometry(data))) }
    case 'grandMaster':
      return { '--fx-lines': svg(grandMasterSvg(cardGeometry(data))) }
    case 'platinum':
    case 'prismatic':
      return { '--fx-sparkle': svg(sparkleSvg(cardGeometry(data))) }
    default:
      return {}
  }
}

/** Whether the browser can show the effects. If not, the card stays plain. */
export function cardEffectsSupported(): boolean {
  const supports = (property: string, value: string) => CSS.supports(property, value)
  return supports('container-type', 'inline-size')
    && supports('mix-blend-mode', 'color-dodge')
    && (supports('mask-composite', 'intersect') || supports('-webkit-mask-composite', 'source-in'))
    // `@property`: without it the strength of the layers has no value.
    && 'registerProperty' in CSS
}

/** Rejects when a picture can't be made, or when `signal` aborts. Call `release` when the effect is gone. */
export async function prepareCardEffect(request: CardEffectRequest, signal: AbortSignal): Promise<{ effect: CardEffect, release: () => void }> {
  signal.throwIfAborted()
  const { key, effect, data } = request
  const pattern = effect.foil && PATTERN_OF[effect.foil]
  const blobs = Object.assign({}, ...await Promise.all([
    shapes(request),
    pattern ? patternTiles(pattern) : {},
    effect.name ? cached(key, ['--fx-letters', '--fx-stamp'], signal, () => drawName(request, signal)) : {},
    effect.foil === 'ultimate' ? cached(key, ['--fx-relief', '--fx-glint'], signal, () => drawEngraving(request, signal)) : {},
  ])) as Blobs
  signal.throwIfAborted()

  const urls = Object.entries(blobs).map(([name, blob]) => [name, URL.createObjectURL(blob)] as const)
  const release = () => urls.forEach(([, url]) => URL.revokeObjectURL(url))
  try {
    // Else the layers would come up one by one. Also finds a broken picture.
    // Our own SVGs are there at once, and not every browser decodes one.
    await Promise.all(urls.map(([name, url]) => {
      if (blobs[name]!.type === 'image/svg+xml') {
        return
      }
      const image = new Image()
      image.src = url
      return image.decode()
    }))
    signal.throwIfAborted()
  }
  catch (error) {
    release()
    throw error
  }
  return {
    effect: {
      ...effect,
      pendulum: data.cardLayout === 'pendulum',
      extended: data.extended !== undefined,
      pictures: Object.fromEntries(urls.map(([name, url]) => [name, `url("${url}")`])),
    },
    release,
  }
}
