import { describe, expect, it } from 'vitest'
import { CARDMARKET_FILES, downloadCardmarket, readRows } from '../../server/utils/cardmarket-download'

const FILE = '{"version":1,"createdAt":"2026-12-28T02:41:41+0100","products":[{"id":1,"name":"\\"A\\" Cell {]"},{"id":2,"name":"Fée \\\\"},{"id":3,"name":""}]}'
const ROWS = [{ id: 1, name: '"A" Cell {]' }, { id: 2, name: 'Fée \\' }, { id: 3, name: '' }]

async function read(text: string, chunkSize = text.length) {
  const bytes = new TextEncoder().encode(text)
  async function* chunks() {
    for (let at = 0; at < bytes.length; at += chunkSize) {
      yield bytes.subarray(at, at + chunkSize)
    }
  }
  const rows: unknown[] = []
  const result = await readRows(chunks(), 'products', row => rows.push(row))
  return { ...result, rows }
}

describe('readRows', () => {
  it.each([1, 2, 7, 1000])('reads every row in chunks of %i bytes', async (chunkSize) => {
    expect(await read(FILE, chunkSize)).toEqual({ createdAt: '2026-12-28T02:41:41+0100', count: 3, rows: ROWS })
  })

  it('reads an empty list', async () => {
    expect(await read('{"createdAt":"2026-12-28T02:41:41+0100","products":[]}')).toMatchObject({ count: 0 })
  })

  it('refuses a file that was cut off anywhere', async () => {
    for (let length = 0; length < FILE.length; length++) {
      await expect(read(FILE.slice(0, length)), FILE.slice(0, length)).rejects.toThrow('incomplete')
    }
  })

  it('refuses something else', async () => {
    await expect(read('<html>Just a moment…</html>')).rejects.toThrow('incomplete or no JSON')
    await expect(read('{"createdAt":"2026-12-28","articles":[]}')).rejects.toThrow('no "products"')
  })
})

describe('downloadCardmarket', () => {
  const single = { idProduct: 7, name: 'Dark Magician', idExpansion: 1, dateAdded: '2007-01-01 00:00:00' }
  function files(overrides: Partial<Record<keyof typeof CARDMARKET_FILES, unknown>> = {}) {
    const createdAt = '2026-12-28T02:41:41+0100'
    const contents = {
      singles: { createdAt, products: [single] },
      sealed: { createdAt, products: [{ idProduct: 9, name: 'Starter Deck', idExpansion: 1 }] },
      prices: { createdAt, priceGuides: [{ 'idProduct': 7, 'trend': 8.59, 'avg30': 7.5, 'trend-foil': 99 }] },
      ...overrides,
    }
    return async (url: string) => {
      const name = (Object.keys(CARDMARKET_FILES) as Array<keyof typeof CARDMARKET_FILES>).find(key => CARDMARKET_FILES[key] === url)!
      return contents[name] instanceof Response ? contents[name] : Response.json(contents[name])
    }
  }

  it('joins the three files; the match decides with the 30-day average', async () => {
    expect(await downloadCardmarket(files())).toEqual({
      products: [{ id: 7, name: 'Dark Magician', expansionId: 1, addedOn: '2007-01-01 00:00:00', price: 7.5 }],
      sealed: [{ name: 'Starter Deck', expansionId: 1 }],
      trendCents: new Map([[7, 859]]),
      priceDate: '2026-12-28',
    })
  })

  it('takes null and 0 as no price, never the "-foil" columns', async () => {
    const { trendCents } = await downloadCardmarket(files({
      prices: { createdAt: '2026-12-28T00:00:00', priceGuides: [{ 'idProduct': 7, 'trend': 0, 'avg30': null, 'trend-foil': 99 }] },
    }))
    expect(trendCents.size).toBe(0)
  })

  it('names the file that failed', async () => {
    await expect(downloadCardmarket(files({ prices: new Response('', { status: 503 }) }))).rejects.toThrow('price_guide_3.json: HTTP 503')
    await expect(downloadCardmarket(files({ singles: { createdAt: 'x', products: [{ ...single, idProduct: '7' }] } })))
      .rejects.toThrow('products_singles_3.json: "idProduct" is not a number')
  })
})
