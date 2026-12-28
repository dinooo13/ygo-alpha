import type { MatchProduct, MatchSealedProduct } from './cardmarket-match'
import { createPace } from './pace'

// Cardmarket's public files for Yu-Gi-Oh! (game 3, ADR 0043): made once a day,
// free to download, no key.
const CATALOG = 'https://downloads.s3.cardmarket.com/productCatalog'
export const CARDMARKET_FILES = {
  singles: `${CATALOG}/productList/products_singles_3.json`,
  sealed: `${CATALOG}/productList/products_nonsingles_3.json`,
  prices: `${CATALOG}/priceGuide/price_guide_3.json`,
}

const TIMEOUT_MS = 5 * 60_000

export interface CardmarketData {
  products: MatchProduct[]
  sealed: MatchSealedProduct[]
  /** Product → trend price in cents; products without one are missing. */
  trendCents: Map<number, number>
  /** The day the price list was made (`YYYY-MM-DD`). */
  priceDate: string
}

export type FetchFile = (url: string) => Promise<Response>

const fetchFile: FetchFile = url => fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) })

/**
 * Reads `{"version": 1, "createdAt": "…", "<list>": [{…}, …]}` row by row:
 * the price list has 18 MB, and parsing it in one go would hold the server's
 * one thread and several times that memory. Rows are flat objects. Throws when
 * the file doesn't end where it should, and on anything unexpected.
 */
export async function readRows(
  chunks: AsyncIterable<Uint8Array>,
  list: string,
  onRow: (row: Record<string, unknown>) => void,
): Promise<{ createdAt: string, count: number }> {
  const pace = createPace()
  const decoder = new TextDecoder()
  let text = ''
  let head: string | undefined
  let count = 0
  const start = new RegExp(`"${list}"\\s*:\\s*\\[`)

  for await (const chunk of chunks) {
    text += decoder.decode(chunk, { stream: true })
    let at = 0
    if (head === undefined) {
      const match = start.exec(text)
      if (!match) {
        continue
      }
      at = match.index + match[0].length
      head = text.slice(0, at)
    }
    for (;;) {
      const end = rowEnd(text, at)
      if (end === -1) {
        break
      }
      onRow(JSON.parse(text.slice(text.indexOf('{', at), end)))
      at = end
      count += 1
      await pace()
    }
    text = text.slice(at)
  }

  text += decoder.decode()
  const createdAt = createdAtOf(`${head ?? ''}${text}`)
  if (head === undefined) {
    throw new Error(`the file has no "${list}"`)
  }
  return { createdAt, count }
}

/** What is left of a complete file, around its rows, is a valid one without any. */
function createdAtOf(frame: string): string {
  let createdAt: unknown
  try {
    createdAt = JSON.parse(frame).createdAt
  }
  catch {
    throw new Error('the file is incomplete or no JSON')
  }
  if (typeof createdAt !== 'string') {
    throw new TypeError('the file has no "createdAt"')
  }
  return createdAt
}

/** The index after the `}` of the row starting at `from`, or -1 when it isn't complete yet. */
function rowEnd(text: string, from: number): number {
  const open = text.indexOf('{', from)
  // The list has ended when its `]` comes first.
  if (open === -1 || text.slice(from, open).includes(']')) {
    return -1
  }
  let inString = false
  for (let i = open + 1; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 0x5C) { // backslash: skip the escaped character
      i++
    }
    else if (code === 0x22) {
      inString = !inString
    }
    else if (code === 0x7D && !inString) {
      return i + 1
    }
  }
  return -1
}

async function readFile(get: FetchFile, url: string, list: string, onRow: (row: Record<string, unknown>) => void) {
  const file = url.slice(url.lastIndexOf('/') + 1)
  try {
    const response = await get(url)
    if (!response.ok || !response.body) {
      throw new Error(`HTTP ${response.status}`)
    }
    return await readRows(response.body, list, onRow)
  }
  catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}

function numberIn(row: Record<string, unknown>, key: string): number {
  const value = row[key]
  if (typeof value !== 'number') {
    throw new TypeError(`"${key}" is not a number`)
  }
  return value
}

function textIn(row: Record<string, unknown>, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') {
    throw new TypeError(`"${key}" is not a text`)
  }
  return value
}

/** A price above zero; Cardmarket writes null or 0 for "none". */
function priceIn(row: Record<string, unknown>, key: string): number | null {
  const value = row[key] === null ? 0 : numberIn(row, key)
  return value > 0 ? value : null
}

/** Downloads the three files. Throws when one fails or is incomplete. */
export async function downloadCardmarket(get: FetchFile = fetchFile): Promise<CardmarketData> {
  const sealed: MatchSealedProduct[] = []
  await readFile(get, CARDMARKET_FILES.sealed, 'products', (row) => {
    sealed.push({ name: textIn(row, 'name'), expansionId: numberIn(row, 'idExpansion') })
  })

  // The "-foil" columns stay unused: they are an abandoned leftover (ADR 0043).
  const trendCents = new Map<number, number>()
  const averages = new Map<number, number>()
  const guide = await readFile(get, CARDMARKET_FILES.prices, 'priceGuides', (row) => {
    const id = numberIn(row, 'idProduct')
    const trend = priceIn(row, 'trend')
    const average = priceIn(row, 'avg30')
    const cents = Math.round((trend ?? 0) * 100)
    if (cents > 0) {
      trendCents.set(id, cents)
    }
    if (average !== null) {
      averages.set(id, average)
    }
  })

  const products: MatchProduct[] = []
  await readFile(get, CARDMARKET_FILES.singles, 'products', (row) => {
    const id = numberIn(row, 'idProduct')
    products.push({
      id,
      name: textIn(row, 'name'),
      expansionId: numberIn(row, 'idExpansion'),
      addedOn: textIn(row, 'dateAdded'),
      price: averages.get(id) ?? null,
    })
  })

  return { products, sealed, trendCents, priceDate: guide.createdAt.slice(0, 10) }
}
