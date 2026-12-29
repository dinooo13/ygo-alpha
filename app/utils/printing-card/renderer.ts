// Draws a printing on a canvas in the browser (ADR 0038). The only module that
// imports the drawing library: load it with `import()`, once there is
// something to draw. A change to the picture needs a higher
// `PRINTING_CARD_VERSION`.

import { BackgroundRunner, Platform } from 'leafer'
import type { IImage, IUI } from 'leafer'
import { YugiohCard as LibraryCard } from 'yugioh-card'
import type { YugiohCardData as LibraryCardData } from 'yugioh-card'
import type { PrintingCardData } from './data'
import { composeExtendedArt, GRAND_MASTER_SILVER } from './extended-drawing'
import { CARD_HEIGHT, CARD_WIDTH } from './size'
import { CARD_ASSET_BASE } from './version'

// Covers the artwork, which the server may have to fetch first.
const TIMEOUT_MS = 15_000

// When a tab is hidden, Leafer starts a worker from a `blob:` URL, which our
// CSP blocks (`worker-src 'self'`). Timers instead of animation frames also
// let a card finish in a hidden tab.
BackgroundRunner.disabled = true
Platform.requestRender = render => window.setTimeout(render)

// The library asks for .png, our assets are .webp.
const getRealURL = Platform.image.getRealURL
Platform.image.getRealURL = (url) => {
  const real = getRealURL(url)
  return real.startsWith(`${CARD_ASSET_BASE}/`) ? real.replace(/\.png$/, '.webp') : real
}

// Leafer loads at most six images at once, and queued ones start only when one
// of these settles. Without a time limit, a request that never ends would block
// every later drawing. An image that failed loads again for the next card.
Platform.origin!.loadImage = (src: string, crossOrigin?: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image()
  image.crossOrigin = crossOrigin ?? null
  const timer = setTimeout(() => {
    // Cancels the request, or the browser would reuse it for the same URL.
    image.src = ''
    reject(new Error(`Image timed out: ${src}`))
  }, TIMEOUT_MS)
  image.onload = () => {
    clearTimeout(timer)
    resolve(image)
  }
  image.onerror = (error) => {
    clearTimeout(timer)
    reject(error)
  }
  image.src = Platform.image.getRealURL(src)
})

// The library fits a text by condensing its last paragraph, and gives up when
// the others alone are too tall: about 500 texts, most of them German, ran
// over ATK/DEF, and others were condensed beyond reading. Smaller print, as on
// real cards, makes every text of the catalog fit with these values.
const MIN_CONDENSED = 0.7
const MIN_FONT_PERCENT = 60

// A gap of 8 px to the line above ATK/DEF, which the library's text box ends
// 8 px below.
const STATS_TEXT_BOTTOM = 1836

function fitText(node: LibraryCard['cardTextNode']) {
  for (let percent = 95; node && percent >= MIN_FONT_PERCENT; percent -= 5) {
    if (node.getLayoutHeight() <= node.height! && node.lastSegmentScaleX >= MIN_CONDENSED) {
      return
    }
    node.set({ fontSizeScale: percent / 100 })
  }
}

function halveImages(nodes: readonly IUI[] | undefined) {
  for (const node of nodes ?? []) {
    if (node.tag === 'Image' && (node as IImage).url?.endsWith('.png')) {
      node.pixelRatio = 0.5
    }
    halveImages(node.children)
  }
}

class PrintingCard extends LibraryCard {
  // Not own fields: the base constructor already draws.
  declare data: LibraryCardData & Pick<PrintingCardData, 'labelLocale' | 'spellTrapLabel'>

  override get spellTrapName() {
    return this.data.spellTrapLabel || super.spellTrapName
  }

  override get attributeUrl() {
    return super.attributeUrl.replace(/-en\.png$/, `-${this.data.labelLocale}.png`)
  }

  override drawCardText() {
    super.drawCardText()
    if (this.showBattleStats) {
      this.cardTextNode?.set({ height: STATS_TEXT_BOTTOM - this.cardTextNode.y! })
    }
    fitText(this.cardTextNode)
  }

  override drawPendulumEffect() {
    super.drawPendulumEffect()
    fitText(this.pendulumEffectNode)
  }

  override draw() {
    super.draw()
    // The files are half the size the layout expects.
    halveImages(this.leafer.children)
  }
}

/** Everything that is printed on the frame: texts, attribute, stars, link arrows. */
class PrintingCardLettering extends PrintingCard {
  override draw() {
    super.draw()
    for (const node of [this.cardFrameNode, this.artworkNode, this.artworkMaskNode]) {
      node?.set({ visible: false })
    }
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality = 0.9): Promise<Blob | null> {
  return new Promise(resolve => canvas.toBlob(resolve, type, quality))
}

export interface SmallPicture {
  width: number
  height: number
  /** WebP quality, 0 to 1. */
  quality: number
}

/** The same picture, smaller. Not a smaller `renderScale`: that would draw the text anew and fit it differently. */
function shrink(canvas: HTMLCanvasElement, { width, height, quality }: SmallPicture): Promise<Blob | null> {
  const small = document.createElement('canvas')
  small.width = width
  small.height = height
  const context = small.getContext('2d')!
  context.imageSmoothingQuality = 'high'
  context.drawImage(canvas, 0, 0, width, height)
  return toBlob(small, 'image/webp', quality)
}

/** Sharp on every screen: the card detail shows the card at most 256 px wide. */
const NAME_WIDTH = 1040
/** The part of the card's height that has the name. */
const NAME_HEIGHT = 0.12

/** Only the name, white on nothing, where it is on the card. Needs no picture. */
class PrintingCardName extends LibraryCard {
  override initLeafer() {
    // Not own fields: the base constructor already draws. The canvas starts in
    // this size; that of a whole card would take 60 ms to create.
    this.cardHeight = CARD_HEIGHT * NAME_HEIGHT
    super.initLeafer()
  }

  override draw() {
    this.drawName()
    this.applyCardScale()
  }
}

/** Draws a card and hands its canvas to `use`. */
async function drawCard<T>(Card: typeof LibraryCard, data: Partial<LibraryCardData>, signal: AbortSignal, use: (canvas: HTMLCanvasElement) => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  const canvas = document.createElement('canvas')
  const card = new Card({
    view: canvas,
    resourcePath: CARD_ASSET_BASE,
    readyTimeout: TIMEOUT_MS,
    data,
  })
  const destroy = () => {
    // At once, not in a later task: Safari is slow to give a canvas back.
    card.leafer.destroy(true)
    canvas.width = canvas.height = 0
  }
  signal.addEventListener('abort', destroy)
  try {
    await card.ready
    signal.throwIfAborted()
    const result = await use(canvas)
    signal.throwIfAborted()
    return result
  }
  finally {
    signal.removeEventListener('abort', destroy)
    if (!signal.aborted) {
      destroy()
    }
  }
}

/**
 * The drawn card as an image (697×1016), or in the size `small` asks for (the
 * list images, ADR 0042). Rejects when an asset or the artwork doesn't load in
 * time, or when `signal` aborts.
 */
export function renderPrintingCard(data: PrintingCardData, signal: AbortSignal, small?: SmallPicture): Promise<Blob> {
  const { extended } = data
  const card = (extended === 'hieroglyphs' ? { ...data, nameColor: GRAND_MASTER_SILVER } : data) as Partial<LibraryCardData>
  return drawCard(PrintingCard, card, signal, async (canvas) => {
    if (extended) {
      // Another card for the lettering (ADR 0046). Its images are loaded already.
      await drawCard(PrintingCardLettering, card, signal, async (lettering) => {
        const artwork = await Platform.origin!.loadImage(data.artwork) as HTMLImageElement
        signal.throwIfAborted()
        composeExtendedArt({ plain: canvas, lettering, artwork, data, border: extended })
      })
    }
    let blob = await (small ? shrink(canvas, small) : toBlob(canvas, 'image/webp'))
    if (!small && blob?.type !== 'image/webp') {
      // Safari has no WebP encoder and answers with a PNG of about 1 MB.
      blob = await toBlob(canvas, 'image/jpeg')
    }
    if (!blob) {
      throw new Error('The drawn card could not be exported')
    }
    return blob
  })
}

/**
 * The letters of the card's name for the rarity effects (ADR 0045): the top 12 %
 * of the card, without anything but the letters. Rejects like `renderPrintingCard`.
 */
export function renderCardName(data: PrintingCardData, signal: AbortSignal): Promise<ImageData> {
  const name = { ...data, nameColor: 'white', renderScale: NAME_WIDTH / CARD_WIDTH }
  return drawCard(PrintingCardName, name as Partial<LibraryCardData>, signal, async canvas =>
    canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height))
}
