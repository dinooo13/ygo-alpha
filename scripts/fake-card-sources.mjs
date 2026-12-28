// Made-up data in place of YGOPRODeck, the German card data repo and
// Cardmarket, for trying an update without fetching the real thing. Loaded into the
// built app, which stays as it is:
//
//   NODE_OPTIONS=--import=$PWD/scripts/fake-card-sources.mjs node .output/server/index.mjs
//
// Every catalog update gets the same 3 cards and takes about 5 seconds, so two
// can overlap. FAKE_CARDS_FAIL=1 makes the card source answer 503. Every price
// update gets a price for each of the 3 cards.
import { gzipSync } from 'node:zlib'

const CARDS = 3
// The import refuses an archive with fewer than 5000 German files.
const GERMAN_FILES = 5000

const cards = Array.from({ length: CARDS }, (_, i) => ({
  id: 900000001 + i,
  name: `Smoke Card ${i + 1}`,
  type: 'Normal Monster',
  desc: 'A made-up card.',
  misc_info: [{ konami_id: i + 1 }],
  card_sets: [{ set_name: 'Smoke Set', set_code: `SMK-EN00${i + 1}`, set_rarity: 'Common', set_rarity_code: '(C)', set_price: '0' }],
}))

// The price update refuses fewer than 50,000 singles or 1000 sealed products.
const SINGLES = 50_000
const SEALED = 1000

function cardmarket(file) {
  const createdAt = '2026-12-28T02:45:00+0100'
  const ids = Array.from({ length: SINGLES }, (_, i) => i + 1)
  switch (file) {
    case 'price_guide_3.json':
      return { version: 1, createdAt, priceGuides: ids.map(idProduct => ({ idProduct, trend: 1.23, avg30: 1.2 })) }
    case 'products_nonsingles_3.json':
      return { version: 1, createdAt, products: ids.slice(0, SEALED).map(id => ({ idProduct: SINGLES + id, name: id === 1 ? 'Smoke Set Booster' : `Box ${id}`, idExpansion: id })) }
    default:
      return {
        version: 1,
        createdAt,
        products: ids.map(id => ({ idProduct: id, name: id <= CARDS ? `Smoke Card ${id}` : `Other Card ${id}`, idExpansion: id <= CARDS ? 1 : 2, dateAdded: '2019-01-01 00:00:00' })),
      }
  }
}

function tarEntry(name, content) {
  const header = Buffer.alloc(512)
  header.write(name, 0)
  header.write('0000644\0', 100)
  header.write('0000000\0', 108)
  header.write('0000000\0', 116)
  header.write(`${content.length.toString(8).padStart(11, '0')}\0`, 124)
  header.write('00000000000\0', 136)
  // The checksum counts itself as eight spaces; '0' is a regular file.
  header.write('        0', 148)
  const checksum = header.reduce((sum, byte) => sum + byte, 0)
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148)
  return Buffer.concat([header, content, Buffer.alloc((512 - content.length % 512) % 512)])
}

function germanCardData() {
  const files = Array.from({ length: GERMAN_FILES }, (_, i) =>
    tarEntry(`repo/de/${i + 1}.json`, Buffer.from(JSON.stringify({ name: `Testkarte ${i + 1}`, effectText: 'Eine erfundene Karte.' }))))
  return gzipSync(Buffer.concat([...files, Buffer.alloc(1024)]))
}

const realFetch = globalThis.fetch

globalThis.fetch = async (input, init) => {
  const { hostname, pathname } = new URL(input instanceof Request ? input.url : input)
  switch (hostname) {
    case 'db.ygoprodeck.com':
      await new Promise(resolve => setTimeout(resolve, 5000))
      return process.env.FAKE_CARDS_FAIL
        ? new Response('down', { status: 503 })
        : Response.json({ data: cards })
    case 'downloads.s3.cardmarket.com':
      return Response.json(cardmarket(pathname.split('/').at(-1)))
    case 'api.github.com':
      return new Response('a'.repeat(40))
    case 'codeload.github.com':
      return new Response(germanCardData())
    default:
      return realFetch(input, init)
  }
}
