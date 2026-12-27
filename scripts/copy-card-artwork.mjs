#!/usr/bin/env node
// Copies the card artworks to a running server's own storage (ADR 0038). Only
// a client: the server picks what is missing, downloads it and sets the pace,
// because the production host has no Node.js outside the app (ADR 0028).

import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'

const MAX_LIMIT = 500
const BATCH = 25

const HELP = `Usage: NUXT_ADMIN_TOKEN=... node scripts/copy-card-artwork.mjs --url URL [options]

Copies card artworks the server doesn't have yet from YGOPRODeck to its
card-artwork folder. Artworks it already has are skipped, so the run can be
stopped at any time and started again.

  --url URL    the server, for example https://your-host (required)
  --limit N    how many to copy, 1 to ${MAX_LIMIT} (default 5)
  --all        copy all of them: about 3 GB and an hour; asks first
  --yes        with --all: don't ask
  --after ID   only artworks with a higher id
  -h, --help   show this help

The token is the server's NUXT_ADMIN_TOKEN.
Exit code 0 = everything asked for was copied; 1 = something failed.`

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
let left = values.all ? Infinity : Number(values.limit)
let after = Number(values.after)
if (!values.url || !URL.canParse(values.url)) {
  fail('--url is required, for example --url https://your-host')
}
if (!token) {
  fail('Set NUXT_ADMIN_TOKEN to the server\'s admin token.')
}
if (!values.all && !(Number.isInteger(left) && left >= 1 && left <= MAX_LIMIT)) {
  fail(`--limit must be from 1 to ${MAX_LIMIT}; use --all to copy everything.`)
}
if (!Number.isInteger(after) || after < 0) {
  fail('--after must be an artwork id.')
}
if (values.all && !values.yes) {
  if (!process.stdin.isTTY) {
    fail('--all needs --yes when there is no terminal to ask in.')
  }
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await prompt.question(`Copy all missing artworks to ${values.url}? Up to 3 GB on its disk, about an hour. [y/N] `)
  prompt.close()
  if (!/^y(es)?$/i.test(answer.trim())) {
    fail('Nothing copied.')
  }
}

async function copyBatch() {
  let response
  try {
    response = await fetch(new URL('/api/admin/catalog/artwork/copy', values.url), {
      method: 'POST',
      headers: { 'authorization': `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ limit: Math.min(BATCH, left), after }),
      redirect: 'manual',
      signal: AbortSignal.timeout(120_000),
    })
    if (response.ok) {
      return await response.json()
    }
  }
  catch (error) {
    return fail(`Stopped: no usable answer from ${values.url} (${error.cause?.message ?? error.message}). Run again to go on.`)
  }
  return fail(`Stopped: ${values.url} answered ${response.status} ${response.statusText}.`)
}

let copied = 0
let failed = 0
while (left > 0) {
  const batch = await copyBatch()
  copied += batch.copied.length
  failed += batch.failed.length
  left -= batch.copied.length + batch.failed.length
  for (const { id, reason } of batch.failed) {
    console.error(`  ${id} failed: ${reason}`)
  }
  console.log(`${copied} copied, ${failed} failed; the server has ${batch.total - batch.missing} of ${batch.total} artworks`)

  if (batch.next === null) {
    break
  }
  after = batch.next
  // The host is down or the disk is full: more requests won't help.
  if (batch.copied.length === 0 && left > 0) {
    fail(`Stopped: the last ${batch.failed.length} in a row failed. Fix the cause and run again (a failed artwork is
only tried again after 10 minutes), or skip them with --after ${after}.`)
  }
}
process.exitCode = failed > 0 ? 1 : 0
