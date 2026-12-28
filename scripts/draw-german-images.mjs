#!/usr/bin/env node
// Draws the German list images and sends them to a running server (ADR 0042),
// with the drawing code of the card detail (app/utils/printing-card), in a
// headless Chromium on this machine: the production host has neither a browser
// nor Node.js outside the app (ADR 0028). The server says what there is to
// draw and what it already has, and hands out the artworks.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { build } from 'esbuild'

const MAX_LIMIT = 500
/** `--all` first draws a few to get going, then these to measure how long the rest takes. */
const WARM_UP = 10
const TRIAL = 40
/** Two at a time: one waits for the network while the other draws. */
const WORKERS = 2
/** A page keeps some memory for every card it drew, so it is replaced now and then. */
const DRAWINGS_PER_PAGE = 250
const MAX_FAILURES_IN_A_ROW = 5
const PROGRESS_EVERY_MS = 10_000

const HELP = `Usage: NUXT_ADMIN_TOKEN=... node scripts/draw-german-images.mjs --url URL [options]

Draws the German card images for the lists and stores them on the server. Only
missing and outdated ones are drawn, so the run can be stopped at any time and
started again, for example after a catalog update.

  --url URL    the server, for example https://your-host (required)
  --limit N    how many to draw, 1 to ${MAX_LIMIT} (default 5)
  --all        draw all of them: draws ${WARM_UP + TRIAL}, says how long the rest takes and
               how much space it needs, and asks. Also deletes the images of
               cards that can no longer be drawn in German.
  --yes        with --all: don't ask
  --after ID   only cards with a higher id
  -h, --help   show this help

The token is the server's NUXT_ADMIN_TOKEN. Needs Playwright's Chromium once:
pnpm exec playwright install chromium
Exit code 0 = everything asked for was drawn; 1 = something failed.`

const root = fileURLToPath(new URL('..', import.meta.url))

function fail(message) {
  console.error(message)
  process.exit(1)
}

function options() {
  try {
    return parseArgs({
      options: {
        url: { type: 'string' },
        limit: { type: 'string', default: '5' },
        all: { type: 'boolean', default: false },
        yes: { type: 'boolean', default: false },
        after: { type: 'string', default: '0' },
        help: { type: 'boolean', short: 'h' },
      },
    }).values
  }
  catch (error) {
    return fail(`${error.message}\n\n${HELP}`)
  }
}

const values = options()
if (values.help) {
  console.log(HELP)
  process.exit(0)
}

const token = process.env.NUXT_ADMIN_TOKEN
const limit = values.all ? Infinity : Number(values.limit)
if (!values.url || !URL.canParse(values.url)) {
  fail('--url is required, for example --url https://your-host')
}
if (!token) {
  fail('Set NUXT_ADMIN_TOKEN to the server\'s admin token.')
}
if (!values.all && !(Number.isInteger(limit) && limit >= 1 && limit <= MAX_LIMIT)) {
  fail(`--limit must be from 1 to ${MAX_LIMIT}; use --all to draw everything.`)
}
if (!/^\d+$/.test(values.after)) {
  fail('--after must be a card id.')
}
if (values.all && !values.yes && !process.stdin.isTTY) {
  fail('--all needs --yes when there is no terminal to ask in.')
}

/** Asks the server; ends the run when it can't be reached or refuses the token. */
async function request(path, init = {}) {
  let response
  try {
    response = await fetch(new URL(path, values.url), {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${token}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(60_000),
    })
  }
  catch (error) {
    return fail(`Stopped: no usable answer from ${values.url} (${error.cause?.message ?? error.message}). Run again to go on.`)
  }
  if ([401, 403].includes(response.status) || (response.status >= 300 && response.status < 400)) {
    return fail(`Stopped: ${values.url} answered ${response.status} ${response.statusText}.`)
  }
  return response
}

async function expectOk(response) {
  if (!response.ok) {
    throw new Error(`the server answered ${response.status} ${response.statusText}`)
  }
  return response
}

async function loadCards() {
  const cards = []
  let after = values.after
  while (after !== null) {
    const page = await (await expectOk(await request(`/api/admin/catalog/german-images?after=${after}`))).json()
    cards.push(...page.cards)
    after = page.next
  }
  return cards
}

/** The artwork from the server's own copy, which fetches a missing one from YGOPRODeck. */
async function loadArtwork(id) {
  for (let attempt = 1; ; attempt++) {
    const response = await request(`/api/catalog/artwork/${id}`)
    if (response.status !== 503 || attempt === 5) {
      return Buffer.from(await (await expectOk(response)).arrayBuffer())
    }
    // Too many downloads are waiting there.
    await sleep(5000)
  }
}

// The app's own modules, for a page of their own.
async function bundleDrawingCode() {
  const { outputFiles } = await build({
    stdin: {
      contents: `
        import messages from '~~/i18n/locales/de/card.json'
        import { germanImage as imageOf, labelsFrom } from '~/utils/printing-card/german-image'
        const label = labelsFrom(messages)
        export const germanImage = (source, artworkId) => imageOf(source, artworkId, label)
        export { GERMAN_IMAGE_FORMAT } from '~/utils/printing-card/german-image'
        export { renderPrintingCard } from '~/utils/printing-card/renderer'`,
      resolveDir: root,
    },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'drawing',
    platform: 'browser',
    alias: { '~': join(root, 'app'), '~~': root },
    logLevel: 'error',
  })
  return outputFiles[0].text
}

const ORIGIN = 'http://drawing.invalid'
/** Loaded before their card is drawn: the renderer doesn't wait long, and a missing image holds up every card on the page. */
const artworks = new Map()

/** Everything the page loads comes from here; it has no other network. */
async function answer(route, code) {
  const { origin, pathname } = new URL(route.request().url())
  const artworkId = /^\/api\/catalog\/artwork\/(\d+)$/.exec(pathname)?.[1]
  if (origin !== ORIGIN) {
    await route.abort()
  }
  else if (pathname === '/') {
    await route.fulfill({ contentType: 'text/html', body: '<!doctype html><script src="/drawing.js"></script>' })
  }
  else if (pathname === '/drawing.js') {
    await route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: code })
  }
  else if (artworks.has(Number(artworkId))) {
    await route.fulfill({ contentType: 'image/jpeg', body: artworks.get(Number(artworkId)) })
  }
  else if (pathname.startsWith('/card-assets/') && existsSync(join(root, 'public', pathname))) {
    await route.fulfill({ path: join(root, 'public', pathname) })
  }
  else {
    await route.abort()
  }
}

async function openPage(browser, code) {
  const page = await browser.newPage()
  await page.route('**/*', route => answer(route, code))
  await page.goto(`${ORIGIN}/`)
  return page
}

/** What there is to do, worked out by the drawing code itself. */
async function plan(page, cards) {
  const counts = { upToDate: 0, outdated: 0, fallback: 0 }
  const jobs = []
  const obsolete = []
  for (let start = 0; start < cards.length; start += 500) {
    const batch = cards.slice(start, start + 500)
    const wanted = await page.evaluate(
      batch => batch.map(source => source.images.map(({ id }) => window.drawing.germanImage(source, id))),
      batch,
    )
    batch.forEach(({ card, images }, cardIndex) => images.forEach(({ id, key, stored, artworkStored }, imageIndex) => {
      const image = wanted[cardIndex][imageIndex]
      if (!image) {
        counts.fallback += 1
        if (key) {
          obsolete.push(id)
        }
      }
      else if (stored && image.key === key) {
        counts.upToDate += 1
      }
      else {
        counts.outdated += stored ? 1 : 0
        jobs.push({ id, name: card.nameDe, artworkStored, ...image })
      }
    }))
  }
  return { ...counts, jobs, obsolete }
}

/** Only the picture: Chromium adds a colour profile (sRGB, the default), and the server takes no metadata. */
function pictureOnly(webp) {
  let at = 12
  while (at < webp.length && webp.toString('latin1', at, at + 4) !== 'VP8 ') {
    const size = webp.readUInt32LE(at + 4)
    at += 8 + size + size % 2
  }
  const end = at + 8 + webp.readUInt32LE(at + 4)
  const picture = webp.subarray(at, end + end % 2)
  const header = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1')
  header.writeUInt32LE(4 + picture.length, 4)
  return Buffer.concat([header, picture])
}

async function drawAndStore(page, { id, key, data }) {
  try {
    artworks.set(id, await loadArtwork(id))
  }
  catch (error) {
    throw new Error(`its artwork: ${error.message}`, { cause: error })
  }
  let base64
  try {
    base64 = await page.evaluate(async (data) => {
      const { renderPrintingCard, GERMAN_IMAGE_FORMAT } = window.drawing
      const blob = await renderPrintingCard(data, new AbortController().signal, GERMAN_IMAGE_FORMAT)
      return new Uint8Array(await blob.arrayBuffer()).toBase64()
    }, data)
  }
  catch (error) {
    throw new Error(error.message.split('\n')[0], { cause: error })
  }
  finally {
    artworks.delete(id)
  }
  const body = pictureOnly(Buffer.from(base64, 'base64'))
  await expectOk(await request(`/api/admin/catalog/german-images/${id}?key=${key}`, {
    method: 'PUT',
    headers: { 'content-type': 'image/webp' },
    body,
  }))
  return body.length
}

function duration(ms) {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) {
    return `${Math.max(1, Math.round(ms / 1000))} s`
  }
  return minutes < 90 ? `${minutes} min` : `${(minutes / 60).toFixed(1)} h`
}

function space(bytes) {
  if (bytes < 1e6) {
    return `${Math.round(bytes / 1000)} KB`
  }
  return bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`
}

const code = await bundleDrawingCode()
let browser
try {
  browser = await chromium.launch()
}
catch (error) {
  fail(`${error.message.split('\n')[0]}\nInstall the browser once with: pnpm exec playwright install chromium`)
}
let page = await openPage(browser, code)

const cards = await loadCards()
const { jobs, obsolete, upToDate, outdated, fallback } = await plan(page, cards)
console.log(`${cards.length} cards. German images: ${upToDate} up to date, ${jobs.length} to draw (${outdated} of them outdated).
${fallback} artworks keep the English scan: no German data, or a card that can't be drawn.`)

const total = { drawn: 0, failed: 0, bytes: 0, ms: 0 }
let failuresInARow = 0

async function draw(queue) {
  const started = performance.now()
  let nextReport = started + PROGRESS_EVERY_MS
  let done = 0
  for (let start = 0; start < queue.length; start += DRAWINGS_PER_PAGE) {
    if (start > 0) {
      await page.close()
      page = await openPage(browser, code)
    }
    const batch = queue.slice(start, start + DRAWINGS_PER_PAGE).values()
    await Promise.all(Array.from({ length: WORKERS }, async () => {
      for (const job of batch) {
        try {
          const bytes = await drawAndStore(page, job)
          total.bytes += bytes
          total.drawn += 1
          failuresInARow = 0
        }
        catch (error) {
          total.failed += 1
          failuresInARow += 1
          console.error(`  ${job.id} (${job.name}) failed: ${error.message}`)
          // Something is down or full: more cards won't help.
          if (failuresInARow === MAX_FAILURES_IN_A_ROW) {
            fail(`Stopped: ${failuresInARow} in a row failed. Fix the cause and run again (the server tries a failed
artwork again after 10 minutes), or skip these cards with --after.`)
          }
        }
        done += 1
        const now = performance.now()
        if (now > nextReport) {
          nextReport = now + PROGRESS_EVERY_MS
          console.log(`  ${done} of ${queue.length}, about ${duration((now - started) / done * (queue.length - done))} left`)
        }
      }
    }))
  }
  const ms = performance.now() - started
  total.ms += ms
  return ms
}

const queue = jobs.slice(0, limit)
const rest = values.all && !values.yes ? queue.slice(WARM_UP + TRIAL) : []
if (rest.length === 0) {
  await draw(queue)
}
else {
  await draw(queue.slice(0, WARM_UP))
  const trialMs = await draw(queue.slice(WARM_UP, WARM_UP + TRIAL))
  const missingArtworks = rest.filter(job => !job.artworkStored).length
  console.log(`Drew ${total.drawn} to measure. The other ${rest.length} take about ${duration(trialMs / TRIAL * rest.length)} and ${space(total.bytes / Math.max(1, total.drawn) * rest.length)} on the server.`)
  if (missingArtworks > 0) {
    console.log(`The server also has to fetch and keep ${missingArtworks} artworks it doesn't have yet, about ${space(missingArtworks * 200e3)}.`)
  }
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  const reply = await prompt.question(`Draw them for ${values.url}? [y/N] `)
  prompt.close()
  if (!/^y(es)?$/i.test(reply.trim())) {
    fail('Stopped. The images drawn so far stay.')
  }
  await draw(rest)
}

if (values.all) {
  for (const id of obsolete) {
    await expectOk(await request(`/api/admin/catalog/german-images/${id}`, { method: 'DELETE' }))
  }
}
await browser.close()

const average = total.drawn > 0 ? `, ${space(total.bytes)} in ${duration(total.ms)} (${Math.round(total.bytes / total.drawn / 1000)} KB and ${(total.ms / 1000 / total.drawn).toFixed(2)} s each)` : ''
console.log(`${total.drawn} drawn${average}, ${total.failed} failed${values.all && obsolete.length > 0 ? `, ${obsolete.length} deleted` : ''}, ${jobs.length - total.drawn} still to draw.`)
process.exitCode = total.failed > 0 ? 1 : 0
