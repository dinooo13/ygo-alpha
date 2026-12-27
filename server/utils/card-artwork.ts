// Our own copy of the card artworks (ADR 0038): `card-artwork/<id>.jpg` next to
// the database, each fetched once from YGOPRODeck when it is first needed.
//
// The state (downloads in progress, recent failures, the limiter) is per
// process. A second process on the same folder can at worst fetch an artwork
// twice: files only appear complete, by a rename.
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { setTimeout as sleep } from 'node:timers/promises'
import { asc, eq } from 'drizzle-orm'
import { resolveDbPath, type useDb } from '../db'
import { catalogCardImage } from '../db/schema'
import { primaryImageFirst } from './card-image-sql'

type Db = ReturnType<typeof useDb>

const UPSTREAM = 'https://images.ygoprodeck.com/images/cards_cropped'
const DOWNLOAD_TIMEOUT_MS = 10_000
const MAX_ARTWORK_BYTES = 2 * 1024 * 1024
const RETRY_AFTER_MS = 10 * 60_000
/** Far longer than a write takes, so another process's temp file is safe. */
const ABANDONED_AFTER_MS = 60 * 60_000

const MAX_DOWNLOADS = 2
const MAX_WAITING = 20
/** Between two download starts: at most 4 per second, well under YGOPRODeck's limit of 20. */
const MIN_START_GAP_MS = 250

export const MAX_COPY_LIMIT = 25
/** One copy call ends in time for a proxy in front of the app; the script calls again. */
const COPY_BUDGET_MS = 20_000
const MAX_FAILURES_IN_A_ROW = 3

export class ArtworkError extends Error {
  constructor(
    /** `unknown`: not a catalog artwork. `busy`: too many downloads waiting. `unavailable`: fetching or storing it failed. */
    readonly code: 'unknown' | 'busy' | 'unavailable',
    message: string,
  ) {
    super(message)
  }
}

export type ArtworkStore = ReturnType<typeof createArtworkStore>

function isCatalogArtwork(db: Db, id: number): boolean {
  return Number.isSafeInteger(id) && id > 0
    && db.select({ id: catalogCardImage.id }).from(catalogCardImage).where(eq(catalogCardImage.id, id)).get() !== undefined
}

/**
 * Whether the image has its end marker. The artworks embed a thumbnail with a
 * marker of its own, so only what follows the start of the scan (FF DA) counts.
 */
function isCompleteJpeg(image: Buffer): boolean {
  if (image.subarray(0, 3).toString('hex') !== 'ffd8ff') {
    return false
  }
  let at = 2
  while (at + 4 <= image.length && image[at] === 0xFF && image[at + 1] !== 0xDA) {
    // Any number of extra FF bytes may stand before a marker.
    at += image[at + 1] === 0xFF ? 1 : 2 + image.readUInt16BE(at + 2)
  }
  return image[at] === 0xFF && image.includes(Buffer.from('ffd9', 'hex'), at)
}

async function download(id: number, fetchImpl: typeof fetch): Promise<Buffer> {
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
  const response = await fetchImpl(`${UPSTREAM}/${id}.jpg`, { redirect: 'error', signal })
  const type = response.headers.get('content-type') ?? 'none'
  if (response.status !== 200 || !response.body || !/^image\/jpeg\s*(;|$)/i.test(type)) {
    response.body?.cancel().catch(() => {})
    throw new Error(`the image host answered ${response.status}, content type ${type}`)
  }

  const chunks: Uint8Array[] = []
  let size = 0
  // The signal again: on Node 22 the one given to fetch can stop covering the
  // body once garbage was collected, and a stalled download would never end.
  for await (const chunk of Readable.fromWeb(response.body as ReadableStream, { signal })) {
    size += chunk.length
    if (size > MAX_ARTWORK_BYTES) {
      throw new Error('the image is larger than 2 MB')
    }
    chunks.push(chunk)
  }
  const image = Buffer.concat(chunks)
  if (!isCompleteJpeg(image)) {
    throw new Error('the answer is not a complete JPEG')
  }
  return image
}

/**
 * The reason behind a failed fetch or write; `fetch` hides it in `cause`, and a
 * host with several addresses fails with an error that has only a code.
 */
function reasonOf(error: unknown): string {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error
  return cause instanceof Error ? cause.message || (cause as NodeJS.ErrnoException).code || cause.name : String(cause)
}

export function createArtworkStore(dir: string, fetchImpl: typeof fetch = fetch) {
  const inProgress = new Map<number, Promise<void>>()
  const failures = new Map<number, { retryAt: number, error: ArtworkError }>()
  let running = 0
  let nextStart = 0
  const waiting: (() => void)[] = []

  const pathOf = (id: number) => join(dir, `${id}.jpg`)
  const fileNames = () => existsSync(dir) ? readdirSync(dir) : []

  // Left behind by a process that was killed while writing.
  for (const name of fileNames().filter(name => name.endsWith('.tmp'))) {
    const written = statSync(join(dir, name), { throwIfNoEntry: false })
    if (written && Date.now() - written.mtimeMs > ABANDONED_AFTER_MS) {
      rmSync(join(dir, name), { force: true })
    }
  }

  async function store(id: number, image: Buffer): Promise<void> {
    await mkdir(dir, { recursive: true })
    const temp = join(dir, `${id}-${randomUUID()}.tmp`)
    try {
      await writeFile(temp, image, { flag: 'wx', flush: true })
      await rename(temp, pathOf(id))
    }
    catch (error) {
      await rm(temp, { force: true }).catch(() => {})
      throw error
    }
  }

  async function fetchArtwork(id: number): Promise<void> {
    if (running < MAX_DOWNLOADS) {
      running += 1
    }
    else {
      // A finished download hands its place to the first in line.
      await new Promise<void>(resolve => waiting.push(resolve))
    }
    try {
      const now = performance.now()
      const start = Math.max(now, nextStart)
      nextStart = start + MIN_START_GAP_MS
      await sleep(start - now)
      await store(id, await download(id, fetchImpl))
    }
    catch (error) {
      const failure = new ArtworkError('unavailable', reasonOf(error))
      failures.set(id, { retryAt: performance.now() + RETRY_AFTER_MS, error: failure })
      console.warn(`[artwork] ${id}: ${failure.message}`)
      throw failure
    }
    finally {
      const next = waiting.shift()
      if (next) {
        next()
      }
      else {
        running -= 1
      }
      inProgress.delete(id)
    }
  }

  /** The artwork's file, fetched first if it isn't there yet. Throws an `ArtworkError`. */
  async function ensure(db: Db, id: number): Promise<string> {
    if (!isCatalogArtwork(db, id)) {
      throw new ArtworkError('unknown', 'not an artwork of the catalog')
    }
    // Nothing is awaited from here until `inProgress` is set, so two requests
    // can't both find neither the file nor a download.
    if (existsSync(pathOf(id))) {
      return pathOf(id)
    }
    let pending = inProgress.get(id)
    if (!pending) {
      const failure = failures.get(id)
      if (failure && performance.now() < failure.retryAt) {
        throw failure.error
      }
      if (waiting.length >= MAX_WAITING) {
        throw new ArtworkError('busy', 'too many artwork downloads are waiting')
      }
      pending = fetchArtwork(id)
      inProgress.set(id, pending)
    }
    await pending
    return pathOf(id)
  }

  /** The ids that have a file. */
  function storedIds(): Set<number> {
    return new Set(fileNames().filter(name => name.endsWith('.jpg')).map(name => Number.parseInt(name, 10)))
  }

  return { ensure, storedIds }
}

export function artworkDir(): string {
  return join(dirname(resolveDbPath()), 'card-artwork')
}

let sharedStore: ArtworkStore | undefined

export function useArtworkStore(): ArtworkStore {
  sharedStore ??= createArtworkStore(artworkDir())
  return sharedStore
}

/** Every card's primary artwork (ADR 0025), ascending. */
function primaryArtworkIds(db: Db): number[] {
  const byCard = new Map<number, number>()
  const images = db
    .select({ id: catalogCardImage.id, cardId: catalogCardImage.cardId })
    .from(catalogCardImage)
    .orderBy(asc(catalogCardImage.cardId), ...primaryImageFirst())
    .all()
  for (const image of images) {
    if (!byCard.has(image.cardId)) {
      byCard.set(image.cardId, image.id)
    }
  }
  return [...byCard.values()].sort((a, b) => a - b)
}

export interface ArtworkCopyResult {
  copied: number[]
  failed: { id: number, reason: string }[]
  /** Pass as `after` to go on; null when no artwork after the last one is missing. */
  next: number | null
  /** Primary artworks in the catalog, and how many of them still have no file. */
  total: number
  missing: number
}

/**
 * Fetches the next `limit` primary artworks above the id `after` that have no
 * file yet, one after the other. Ends early when time is up or after three
 * failures in a row (the host is down, the disk is full).
 */
export async function copyArtworks(
  db: Db,
  store: ArtworkStore,
  { limit, after }: { limit: number, after: number },
): Promise<ArtworkCopyResult> {
  const deadline = performance.now() + COPY_BUDGET_MS
  const ids = primaryArtworkIds(db)
  const stored = store.storedIds()
  const missing = ids.filter(id => !stored.has(id))
  const queue = missing.filter(id => id > after)

  const copied: number[] = []
  const failed: { id: number, reason: string }[] = []
  let done = 0
  let failuresInARow = 0
  while (done < Math.min(limit, queue.length) && failuresInARow < MAX_FAILURES_IN_A_ROW && performance.now() < deadline) {
    const id = queue[done]!
    done += 1
    try {
      await store.ensure(db, id)
      copied.push(id)
      failuresInARow = 0
    }
    catch (error) {
      failed.push({ id, reason: reasonOf(error) })
      failuresInARow += 1
    }
  }

  return {
    copied,
    failed,
    next: done < queue.length ? queue[done - 1]! : null,
    total: ids.length,
    missing: missing.length - copied.length,
  }
}
