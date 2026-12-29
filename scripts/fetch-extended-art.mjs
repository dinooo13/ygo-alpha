// The printings with extended art (ADR 0046): reads Yugipedia's set lists,
// which mark them per set code and rarity, and writes them as
// app/utils/printing-card/extended-art.json. Run it when a new set has some:
//
//   pnpm extended-art:fetch
//
// Which sets have extended art is on the page "Extended art". Only the English
// TCG lists: the other languages share the numbers. Grand Master Rares are left
// out, they always have it. "ur?" means that the same set code and rarity also
// exists with the normal artwork.

import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const API = 'https://yugipedia.com/api.php'
const OUTPUT = new URL('../app/utils/printing-card/extended-art.json', import.meta.url)
const LIST = 'Set Card Lists:'
const LANGUAGE = ' (TCG-EN)'

/** The rarities that come with extended art, as keys of shared/rarity.ts; null: always extended, so not listed. */
const RARITY_KEYS = { 'Ultra Rare': 'ur', 'Starlight Rare': 'str', 'Grand Master Rare': null }

/** The TCG sets in the table of the page "Extended art": cards, OCG sets, TCG sets. */
export function extendedSets(wikitext) {
  const sets = wikitext.split('\n|-').slice(1).flatMap((row) => {
    const column = row.split(/\n\| ?/)[3] ?? ''
    return [...column.matchAll(/''\[\[([^\]|]+)/g)].map(match => match[1].trim())
  })
  return [...new Set(sets)]
}

/** `{ 'MAMS-EN001': ['ur?', 'str'] }` from the wikitext of one set list. */
export function extendedPrintings(wikitext) {
  const extended = new Map()
  const normal = new Set()
  for (const [, block] of wikitext.matchAll(/\{\{Set list\|([\s\S]*?)\n\}\}/g)) {
    const [head, ...lines] = block.split('\n')
    const defaults = /rarities=([^|]*)/.exec(head)?.[1] ?? ''
    for (const line of lines) {
      const [entry, note = ''] = line.split('//')
      const [code, name, rarities] = entry.split(';').map(part => part.trim())
      if (!code || !name) {
        continue
      }
      for (const rarity of (rarities || defaults).split(',').map(part => part.trim()).filter(Boolean)) {
        if (!/extended art/i.test(note)) {
          normal.add(`${code}|${rarity}`)
          continue
        }
        if (!(rarity in RARITY_KEYS)) {
          throw new Error(`${code}: extended art on a ${rarity}, which has no look yet`)
        }
        extended.set(`${code}|${rarity}`, { code, rarity })
      }
    }
  }
  const printings = {}
  for (const [key, { code, rarity }] of extended) {
    if (RARITY_KEYS[rarity]) {
      (printings[code] ??= []).push(RARITY_KEYS[rarity] + (normal.has(key) ? '?' : ''))
    }
  }
  return printings
}

async function pages(titles) {
  // One request at a time, about a second apart.
  await sleep(1000)
  const query = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: titles.join('|') })
  const response = await fetch(`${API}?${query}`, { headers: { 'user-agent': 'Mozilla/5.0' } })
  if (!response.ok) {
    throw new Error(`Yugipedia answered ${response.status}`)
  }
  return new Map((await response.json()).query.pages.map(page => [page.title, page.revisions?.[0].slots.main.content ?? null]))
}

async function main() {
  const [overview] = (await pages(['Extended art'])).values()
  const sets = extendedSets(overview ?? '')
  const printings = {}
  for (let i = 0; i < sets.length; i += 20) {
    for (const [title, wikitext] of await pages(sets.slice(i, i + 20).map(set => LIST + set + LANGUAGE))) {
      const found = wikitext === null ? {} : extendedPrintings(wikitext)
      Object.assign(printings, found)
      console.log(`${title.slice(LIST.length, -LANGUAGE.length)}: ${wikitext === null ? 'no list yet' : `${Object.keys(found).length} cards`}`)
    }
  }
  if (Object.keys(printings).length === 0) {
    throw new Error('No extended art found: Yugipedia\'s pages may have another layout now')
  }
  const lines = Object.entries(printings).sort(([a], [b]) => a < b ? -1 : 1)
    .map(([code, rarities]) => `  ${JSON.stringify(code)}: [${rarities.sort().reverse().map(rarity => JSON.stringify(rarity)).join(', ')}]`)
  writeFileSync(OUTPUT, `{\n${lines.join(',\n')}\n}\n`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main()
}
