// Made-up card data in place of YGOPRODeck and the German card data repo, for
// trying a catalog update without fetching the real thing. Loaded into the
// built app or its `sync-catalog` command, which stay as they are:
//
//   NODE_OPTIONS=--import=$PWD/scripts/fake-card-sources.mjs node .output/server/index.mjs
//
// Every update gets the same 3 cards and takes about 5 seconds, so two can
// overlap. FAKE_CARDS_FAIL=1 makes the card source answer 503.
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
}))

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
  const { hostname } = new URL(input instanceof Request ? input.url : input)
  switch (hostname) {
    case 'db.ygoprodeck.com':
      await new Promise(resolve => setTimeout(resolve, 5000))
      return process.env.FAKE_CARDS_FAIL
        ? new Response('down', { status: 503 })
        : Response.json({ data: cards })
    case 'api.github.com':
      return new Response('a'.repeat(40))
    case 'codeload.github.com':
      return new Response(germanCardData())
    default:
      return realFetch(input, init)
  }
}
