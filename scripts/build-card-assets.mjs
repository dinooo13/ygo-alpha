#!/usr/bin/env node
// Builds public/card-assets/ (ADR 0038): the frames, icons and fonts the
// browser needs to draw a printing, as half-size WebP from a pinned commit of
// the yugioh-card repository, plus our German attribute icons.
//
// Usage: pnpm assets:cards   (needs the network, Playwright's Chromium and Node 22.18+)
//
// The output is committed. A run that finds a manifest checks every download
// against it. It also writes a contact sheet to the temp folder, to look at
// before committing.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { CARD_ASSET_BASE } from '../app/utils/printing-card/version.ts'

const REPO = 'kooriookami/yugioh-card'
const COMMIT = '95501fd49cacde23ea395fa3c34f8f232e859608' // tag 2.0.0-beta.4
const SOURCE = `https://raw.githubusercontent.com/${REPO}/${COMMIT}/src/assets/yugioh-card/yugioh`
const QUALITY = 0.9

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '../public')
const OUT = join(PUBLIC, CARD_ASSET_BASE)
const MANIFEST = join(OUT, 'manifest.json')
const SHEET = join(tmpdir(), 'ygo-card-assets-sheet.png')

const FRAMES = ['normal', 'effect', 'ritual', 'fusion', 'synchro', 'xyz']
const DIRECTIONS = ['up', 'right-up', 'right', 'right-down', 'down', 'left-down', 'left', 'left-up']

// The German word per attribute icon. `top` and `baseline` are the rows of the
// English word in upstream's 128 px icon. The capitals are as high as the
// English ones, but lower in the two long words.
const GERMAN_ICONS = {
  dark: { word: 'FINSTERNIS', top: 6, baseline: 25, capHeight: 15 },
  light: { word: 'LICHT', top: 6, baseline: 25, capHeight: 18 },
  earth: { word: 'ERDE', top: 6, baseline: 25, capHeight: 18 },
  water: { word: 'WASSER', top: 7, baseline: 26, capHeight: 18 },
  fire: { word: 'FEUER', top: 6, baseline: 25, capHeight: 18 },
  wind: { word: 'WIND', top: 6, baseline: 26, capHeight: 18 },
  divine: { word: 'GÖTTLICH', top: 11, baseline: 28, capHeight: 15 },
  spell: { word: 'ZAUBER', top: 6, baseline: 23, capHeight: 17 },
  trap: { word: 'FALLE', top: 6, baseline: 24, capHeight: 17 },
}

const IMAGES = [
  ...[...FRAMES, 'link', 'spell', 'trap', ...FRAMES.map(frame => `${frame}-pendulum`), 'mask', 'mask-pendulum'].map(name => `card-${name}`),
  ...Object.keys(GERMAN_ICONS).map(name => `attribute-${name}-en`),
  ...['continuous', 'counter', 'equip', 'field', 'quick-play', 'ritual'].map(name => `icon-${name}`),
  ...DIRECTIONS.flatMap(name => [`arrow-${name}-on`, `arrow-${name}-off`]),
  'level',
  'rank',
]
// The library requests these two for every card but never shows them.
const PLACEHOLDERS = ['attribute-rare', 'twentieth']
const VECTORS = ['atk-def', 'atk-link']
const FONTS = ['ygo-en', 'ygo-en-italic', 'ygo-en-name', 'ygo-en-race', 'ygo-atk-def', 'ygo-link', 'ygo-password']
const ICON_FONT = 'ygo-en-race'

const sha256 = data => createHash('sha256').update(data).digest('hex')

const known = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : null
const knownSources = new Map(known?.commit === COMMIT
  ? known.files.flatMap(file => (file.sources ?? []).map(source => [source.path, source.sha256]))
  : [])

async function download(path) {
  const response = await fetch(`${SOURCE}/${path}`)
  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status}`)
  }
  const data = Buffer.from(await response.arrayBuffer())
  const hash = sha256(data)
  if (knownSources.has(path) && knownSources.get(path) !== hash) {
    throw new Error(`${path}: the download does not match the manifest`)
  }
  return { path, sha256: hash, data }
}

/** Runs in the page: helpers for decoding, halving and drawing the icons. */
function installPageHelpers() {
  const fromBase64 = base64 => Uint8Array.from(atob(base64), char => char.charCodeAt(0))
  const decode = base64 => createImageBitmap(new Blob([fromBase64(base64)], { type: 'image/png' }))

  async function encode(canvas, quality) {
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality })
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    }
    return btoa(binary)
  }

  // Odd sides round up, so one output pixel is exactly 2×2 source pixels and
  // frames, masks and icons stay aligned.
  function halve(image, quality) {
    const canvas = new OffscreenCanvas(Math.ceil(image.width / 2), Math.ceil(image.height / 2))
    const context = canvas.getContext('2d')
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, image.width / 2, image.height / 2)
    return encode(canvas, quality)
  }

  function pixels(image) {
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
    context.drawImage(image, 0, 0)
    return context.getImageData(0, 0, image.width, image.height)
  }

  /**
   * The English icon without its word. The pixels below it come from the
   * label-free icon, whose orb is the same; its larger symbol reaches into
   * some words, and there the gap is filled from the pixels around it.
   */
  function withoutWord(english, plain, { top, baseline }) {
    const out = pixels(english)
    const bare = pixels(plain)
    const { width, height } = out
    const at = (x, y) => (y * width + x) * 4
    const whiteness = (image, x, y) => Math.min(image.data[at(x, y)], image.data[at(x, y) + 1], image.data[at(x, y) + 2])
    const near = (x, y, reach, test) => {
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          if (x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < height && test(x + dx, y + dy)) {
            return true
          }
        }
      }
      return false
    }
    const original = new ImageData(new Uint8ClampedArray(out.data), width, height)
    const inWord = (x, y) => y >= top - 1 && y <= baseline
      && (whiteness(original, x, y) - whiteness(bare, x, y) > 12 || original.data[at(x, y) + 3] - bare.data[at(x, y) + 3] > 12)
    const inSymbol = (x, y) => y >= baseline - 7 && whiteness(bare, x, y) > 150

    const gaps = []
    for (let y = top - 2; y <= baseline + 1; y++) {
      for (let x = 0; x < width; x++) {
        if (!near(x, y, 1, inWord)) {
          continue
        }
        if (near(x, y, 2, inSymbol)) {
          gaps.push(at(x, y))
          continue
        }
        for (let channel = 0; channel < 4; channel++) {
          out.data[at(x, y) + channel] = bare.data[at(x, y) + channel]
        }
      }
    }
    // Fill the gaps smoothly: repeated averaging of the four neighbours.
    const smooth = Float32Array.from(out.data)
    for (let round = 0; round < 400; round++) {
      for (const i of gaps) {
        for (let channel = 0; channel < 4; channel++) {
          const k = i + channel
          smooth[k] = (smooth[k - 4] + smooth[k + 4] + smooth[k - width * 4] + smooth[k + width * 4]) / 4
        }
      }
    }
    for (const i of gaps) {
      for (let channel = 0; channel < 4; channel++) {
        out.data[i + channel] = smooth[i + channel]
      }
    }
    return out
  }

  // Of the font size. The English words are set wide; a long German word
  // first loses that spacing, then it is condensed.
  const TRACKING = { wide: 0.09, tight: 0.035 }
  const MAX_WIDTH = 100 // the widest English word (WATER) has 98

  async function germanIcon({ english, plain, icon, font, quality }) {
    const [englishImage, plainImage] = await Promise.all([decode(english), decode(plain)])
    const canvas = new OffscreenCanvas(englishImage.width, englishImage.height)
    const context = canvas.getContext('2d')
    context.putImageData(withoutWord(englishImage, plainImage, icon), 0, 0)

    context.font = `100px ${font}`
    const size = icon.capHeight / context.measureText('H').actualBoundingBoxAscent * 100
    context.font = `${size}px ${font}`
    const letters = icon.word.replace('Ö', 'O')
    const measure = (spacing) => {
      context.letterSpacing = `${size * spacing}px`
      const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right } = context.measureText(letters)
      return { left, width: left + right }
    }
    const tracking = measure(TRACKING.wide).width > MAX_WIDTH ? TRACKING.tight : TRACKING.wide
    const box = measure(tracking)
    const scale = Math.min(1, MAX_WIDTH / box.width)
    const start = canvas.width / 2 - box.width * scale / 2
    context.setTransform(scale, 0, 0, 1, start, icon.baseline)
    context.fillStyle = context.strokeStyle = '#fff'
    context.lineJoin = 'round'
    // Condensing thins the stems; a hairline outline brings them back.
    context.lineWidth = icon.capHeight * (1 - scale) * 0.09
    context.fillText(letters, box.left, 0)
    if (scale < 1) {
      context.strokeText(letters, box.left, 0)
    }
    // At this size the font's own dots run into the O, and they sit on the
    // edge of the orb: ours keep a gap and get a soft shade behind them.
    const umlaut = icon.word.indexOf('Ö')
    if (umlaut >= 0) {
      const before = context.measureText(letters.slice(0, umlaut)).width
      const middle = start + (box.left + before + (context.measureText('O').width - size * tracking) / 2) * scale
      context.resetTransform()
      context.shadowColor = 'rgb(40 20 0 / 70%)'
      context.shadowBlur = 3
      for (const side of [-1, 1]) {
        context.beginPath()
        context.arc(middle + side * 3.4, icon.baseline - icon.capHeight - 4.4, 2.3, 0, 2 * Math.PI)
        context.fill()
      }
    }
    return halve(await createImageBitmap(canvas), quality)
  }

  window.cardAssets = {
    halve: async (base64, quality) => halve(await decode(base64), quality),
    placeholder: (quality) => {
      const canvas = new OffscreenCanvas(1, 1)
      canvas.getContext('2d')
      return encode(canvas, quality)
    },
    germanIcon,
    async loadFont(name, base64) {
      const face = new FontFace(name, fromBase64(base64))
      document.fonts.add(await face.load())
    },
  }
}

/** All images on a checkerboard, the attribute icons enlarged and in pairs. */
async function writeContactSheet(browser, images) {
  const tile = (name, width) => {
    const data = images.get(name)
    const type = name.endsWith('.svg') ? 'image/svg+xml' : 'image/webp'
    return `<figure><img width="${width}" src="data:${type};base64,${data.toString('base64')}"><figcaption>${name}</figcaption></figure>`
  }
  const icons = ['en', 'de'].map(locale => `<section>${Object.keys(GERMAN_ICONS).map(name => tile(`attribute-${name}-${locale}.webp`, 128)).join('')}</section>`)
  const rest = [...images.keys()].filter(name => !name.startsWith('attribute-') || name === 'attribute-rare.webp')
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.setContent(`<style>
    body { margin: 16px; font: 11px sans-serif; background: repeating-conic-gradient(#b5b5b5 0 25%, #8f8f8f 0 50%) 0 0 / 24px 24px }
    section { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; align-items: end }
    figure { margin: 0 } img { display: block } figcaption { background: #fff; padding: 1px 3px }
  </style>${icons.join('')}<section>${rest.map(name => tile(name, name.startsWith('card-') ? 168 : 72)).join('')}</section>`)
  await page.evaluate(() => Promise.all([...document.images].map(image => image.decode())))
  writeFileSync(SHEET, await page.screenshot({ fullPage: true }))
}

const names = [
  ...IMAGES.map(name => `image/${name}.png`),
  ...Object.keys(GERMAN_ICONS).map(name => `image/attribute-${name}.png`),
  ...VECTORS.map(name => `image/${name}.svg`),
  ...FONTS.map(name => `font/${name}.woff2`),
]
const sources = new Map((await Promise.all(names.map(download))).map(source => [source.path, source]))
const source = path => sources.get(path)
const base64 = path => source(path).data.toString('base64')

const outputs = [] // { path, data, sources }
const add = (path, data, from = []) => outputs.push({ path, data, sources: from.map(({ path, sha256 }) => ({ path, sha256 })) })

const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.evaluate(installPageHelpers)

  for (const name of IMAGES) {
    const from = `image/${name}.png`
    const webp = await page.evaluate(([data, quality]) => window.cardAssets.halve(data, quality), [base64(from), QUALITY])
    add(`image/${name}.webp`, Buffer.from(webp, 'base64'), [source(from)])
  }
  const fontPath = `font/${ICON_FONT}.woff2`
  await page.evaluate(([name, data]) => window.cardAssets.loadFont(name, data), [ICON_FONT, base64(fontPath)])
  for (const [name, icon] of Object.entries(GERMAN_ICONS)) {
    const [english, plain] = [`image/attribute-${name}-en.png`, `image/attribute-${name}.png`]
    const webp = await page.evaluate(
      options => window.cardAssets.germanIcon(options),
      { english: base64(english), plain: base64(plain), icon, font: ICON_FONT, quality: QUALITY },
    )
    add(`image/attribute-${name}-de.webp`, Buffer.from(webp, 'base64'), [source(english), source(plain), source(fontPath)])
  }
  for (const name of PLACEHOLDERS) {
    add(`image/${name}.webp`, Buffer.from(await page.evaluate(quality => window.cardAssets.placeholder(quality), QUALITY), 'base64'))
  }
  for (const path of [...VECTORS.map(name => `image/${name}.svg`), ...FONTS.map(name => `font/${name}.woff2`)]) {
    add(path, source(path).data, [source(path)])
  }
  add('font/font-list.json', Buffer.from(`${JSON.stringify(FONTS, null, 2)}\n`))

  await writeContactSheet(browser, new Map(outputs.filter(file => file.path.startsWith('image/')).map(file => [file.path.slice('image/'.length), file.data])))
}
finally {
  await browser.close()
}

outputs.sort((a, b) => a.path < b.path ? -1 : 1)
rmSync(OUT, { recursive: true, force: true })
for (const { path, data } of outputs) {
  mkdirSync(dirname(join(OUT, 'yugioh', path)), { recursive: true })
  writeFileSync(join(OUT, 'yugioh', path), data)
}
writeFileSync(MANIFEST, `${JSON.stringify({
  repository: `https://github.com/${REPO}`,
  commit: COMMIT,
  quality: QUALITY,
  files: outputs.map(({ path, data, sources }) => ({ path, bytes: data.length, sha256: sha256(data), sources })),
}, null, 2)}\n`)

const total = outputs.reduce((sum, file) => sum + file.data.length, 0)
console.log(`${outputs.length} files, ${(total / 1024).toFixed(0)} KB in ${OUT}`)
console.log(`Contact sheet: ${SHEET}`)
