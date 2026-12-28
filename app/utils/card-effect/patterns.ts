// The patterns of the foils as tiles for CSS masks (ADR 0045): computed here,
// always the same, and only when a rarity needs them. The owner approved
// exactly these; another seed is another pattern.

type Random = () => number

/** A small generator (Lehmer) with a fixed start, so every browser draws the same pattern. */
export function seeded(seed: number): Random {
  let state = seed
  return () => (state = state * 16807 % 2147483647) / 2147483647
}

const svg = (size: number, shapes: string, attributes = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"${attributes}>${shapes}</svg>`

/** Eight-pointed stars. */
export function starsSvg(random = seeded(860232640)): string {
  let shapes = ''
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      const radius = 2.6 + random() * 4.4
      const x = 8.3 + i * 16.6 + (random() - 0.5) * 5
      const y = 8.3 + j * 16.6 + (random() - 0.5) * 5
      const points = Array.from({ length: 16 }, (_, k) => {
        const angle = Math.PI * k / 8 + x
        const reach = k % 2 ? radius * 0.4 : radius
        return `${(x + reach * Math.cos(angle)).toFixed(1)},${(y + reach * Math.sin(angle)).toFixed(1)}`
      })
      shapes += `<polygon points="${points.join(' ')}" opacity="${(0.35 + 0.6 * random()).toFixed(2)}"/>`
    }
  }
  return svg(100, shapes)
}

/** Overlapping rectangles of many sizes. */
export function mosaicSvg(random = seeded(924642057)): string {
  const size = 60
  let shapes = ''
  for (let n = 0; n < 620; n++) {
    const width = 1 + Math.floor(random() ** 2.8 * 7)
    const height = 1 + Math.floor(random() ** 2.6 * 7)
    const x = Math.floor(random() * size)
    const y = Math.floor(random() * size)
    const opacity = (0.06 + 0.6 * random() ** 2).toFixed(2)
    // One that runs over an edge goes on at the opposite one.
    for (const left of [x, x - size]) {
      for (const top of [y, y - size]) {
        if (left + width > 0 && top + height > 0) {
          shapes += `<rect x="${left}" y="${top}" width="${width}" height="${height}" opacity="${opacity}"/>`
        }
      }
    }
  }
  return svg(size, shapes)
}

/** Splinters: a shaken grid, each cell cut in two. */
export function splintersSvg(random = seeded(109860957)): string {
  const cells = 6
  const shaken = (index: number) => index * 100 / cells + (index % cells ? random() * 13 - 6.5 : 0)
  const grid = Array.from({ length: cells + 1 }, (_, i) =>
    Array.from({ length: cells + 1 }, (_, j): [number, number] => [shaken(i), shaken(j)]))
  // Opposite edges match.
  for (let k = 0; k <= cells; k++) {
    grid[cells]![k]![1] = grid[0]![k]![1]
    grid[k]![cells]![0] = grid[k]![0]![0]
  }
  let shapes = ''
  const splinter = (...corners: Array<[number, number]>) => {
    const points = corners.map(corner => corner.map(value => value.toFixed(1)).join(','))
    shapes += `<polygon points="${points.join(' ')}" opacity="${(0.75 * random() ** 1.6).toFixed(2)}"/>`
  }
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      const [a, b, c, d] = [grid[i]![j]!, grid[i + 1]![j]!, grid[i + 1]![j + 1]!, grid[i]![j + 1]!]
      if (random() > 0.5) {
        splinter(a, b, c)
        splinter(a, c, d)
      }
      else {
        splinter(a, b, d)
        splinter(b, c, d)
      }
    }
  }
  return svg(100, shapes)
}

/** Small bubbles. */
export function bubblesSvg(random = seeded(1078226295)): string {
  const cells = 19
  let shapes = ''
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      const [x, y] = [i, j].map(index => ((index + 0.5 + random() * 0.7 - 0.35) * 100 / cells).toFixed(1))
      shapes += `<circle cx="${x}" cy="${y}" r="${(1.7 + random() * 1.3).toFixed(1)}" opacity="${(0.12 + 0.75 * random()).toFixed(2)}"/>`
    }
  }
  return svg(100, shapes)
}

/** A fine, veined grain. */
export function grainSvg(): string {
  return svg(300, '<filter id="n" x="0" y="0" width="1" height="1"><feTurbulence type="turbulence" baseFrequency=".09" numOctaves="2" seed="4" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 9 0 0 0 -1.4"/></filter><rect width="300" height="300" filter="url(#n)"/>', ' width="300" height="300"')
}

const DOTS = 64
const DOT_PIXELS = 10

export interface DotTiles {
  /** The dots that shine, row by row. */
  light: number[]
  /** Their dark counterpart. */
  dark: number[]
  /** The few that sparkle. 0: none here. */
  sparks: number[]
}

/** How strong each of the 64×64 dots of the Secret family is, row by row. */
export function dotTiles(random = seeded(748679086)): DotTiles {
  const noise = Array.from({ length: 64 }, random)
  /** Smooth noise, 0 to 1: patches where the rows show, and patches without. */
  const field = (i: number, j: number) => {
    const [u, v] = [i / 8, j / 8]
    const [column, row] = [Math.floor(u), Math.floor(v)]
    const [s, q] = [u - column, v - row]
    const at = (x: number, y: number) => noise[(x % 8) + (y % 8) * 8]!
    return (at(column, row) * (1 - s) + at(column + 1, row) * s) * (1 - q)
      + (at(column, row + 1) * (1 - s) + at(column + 1, row + 1) * s) * q
  }
  const light: number[] = []
  const sparks: number[] = []
  for (let j = 0; j < DOTS; j++) {
    for (let i = 0; i < DOTS; i++) {
      const bright = field(i, j) > 0.45 ? j % 2 === 1 : random() < 0.5
      light.push(bright ? 0.75 + 0.25 * random() : (field(i, j) > 0.45 ? 0.1 : 0.3) + 0.25 * random())
    }
  }
  for (let j = 0; j < DOTS; j++) {
    for (let i = 0; i < DOTS; i++) {
      sparks.push(random() < 0.14 + 0.7 * Math.max(0, field(i + 3, j + 29) - 0.42) ? 0.55 + 0.45 * random() : 0)
    }
  }
  return { light, dark: light.map(value => 1 - value), sparks }
}

/** A tile as a picture: round dots, or whole squares. */
function drawDots(strengths: number[], radius: number | null): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = DOTS * DOT_PIXELS
  const context = canvas.getContext('2d')!
  strengths.forEach((strength, index) => {
    if (strength === 0) {
      return
    }
    const [x, y] = [index % DOTS * DOT_PIXELS, Math.floor(index / DOTS) * DOT_PIXELS]
    context.globalAlpha = strength
    if (radius === null) {
      context.fillRect(x, y, DOT_PIXELS, DOT_PIXELS)
      return
    }
    context.beginPath()
    context.arc(x + DOT_PIXELS / 2, y + DOT_PIXELS / 2, DOT_PIXELS * radius, 0, 7)
    context.fill()
  })
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    canvas.width = canvas.height = 0
    if (blob) {
      resolve(blob)
    }
    else {
      reject(new Error('A foil pattern could not be exported'))
    }
  }))
}

export type PatternName = 'stars' | 'splinters' | 'mosaic' | 'bubbles' | 'grain' | 'dots'

const svgBlob = (source: string) => new Blob([source], { type: 'image/svg+xml' })

const PATTERNS: Record<PatternName, () => Promise<Record<string, Blob>>> = {
  stars: async () => ({ '--fx-pattern': svgBlob(starsSvg()) }),
  splinters: async () => ({ '--fx-pattern': svgBlob(splintersSvg()) }),
  mosaic: async () => ({ '--fx-pattern': svgBlob(mosaicSvg()) }),
  bubbles: async () => ({ '--fx-pattern': svgBlob(bubblesSvg()) }),
  grain: async () => ({ '--fx-pattern': svgBlob(grainSvg()) }),
  dots: async () => {
    const { light, dark, sparks } = dotTiles()
    const [lightTile, darkTile, sparkTile] = await Promise.all([drawDots(light, 0.43), drawDots(dark, null), drawDots(sparks, 0.48)])
    return { '--fx-dots': lightTile, '--fx-dots-dark': darkTile, '--fx-sparks': sparkTile }
  },
}

const made = new Map<PatternName, Promise<Record<string, Blob>>>()

/** The tiles of a pattern by the CSS variable they belong in, computed once per visit. */
export function patternTiles(name: PatternName): Promise<Record<string, Blob>> {
  let tiles = made.get(name)
  if (!tiles) {
    tiles = PATTERNS[name]()
    tiles.catch(() => made.delete(name))
    made.set(name, tiles)
  }
  return tiles
}
