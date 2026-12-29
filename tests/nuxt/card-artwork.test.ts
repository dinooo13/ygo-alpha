// @vitest-environment node
// Our own copy of the card artworks (ADR 0038): what is fetched, how often,
// and that only complete JPEGs and PNGs are ever stored. The host is a local server.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer, IncomingMessage, ServerResponse, type RequestListener, type Server } from 'node:http'
import { Socket, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { createEvent } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as schema from '../../server/db/schema'
import { artworkType, copyArtworks, createArtworkStore } from '../../server/utils/card-artwork'
import { sendImageFile } from '../../server/utils/image-file'

/** The start, a metadata segment that ends like an embedded thumbnail, then the image data and its end. */
const JPEG_HEAD = Buffer.from('ffd8ffe10008ffd80000ffd9', 'hex')
const JPEG = Buffer.concat([JPEG_HEAD, Buffer.from('ffda0002', 'hex'), Buffer.alloc(5000, 7), Buffer.from('ffd9', 'hex')])
/** The signature, some data, and the empty last chunk. */
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(5000, 7), Buffer.from('0000000049454e44ae426082', 'hex')])
const UPSTREAM = 'https://images.ygoprodeck.com'
const MB = 1024 * 1024

let dir: string
let db: ReturnType<typeof createTestDb>
let server: Server | undefined
let requested: string[]
let clock: number

/** Cards 1–40, each with its own artwork; card 1 also has the alternate 101. */
function createTestDb() {
  const testDb = drizzle(new Database(':memory:'), { schema })
  migrate(testDb, { migrationsFolder: './server/db/migrations' })
  const ids = Array.from({ length: 40 }, (_, index) => index + 1)
  testDb.insert(schema.catalogCard).values(ids.map(id => ({ id, name: `Card ${id}`, type: 'Spell Card', desc: '', syncedAt: new Date() }))).run()
  testDb.insert(schema.catalogCardImage).values([
    ...ids.map(id => ({ id, cardId: id, imageUrl: 'https://evil.example/x.jpg', imageUrlCropped: 'https://evil.example/x.jpg' })),
    { id: 101, cardId: 1, imageUrl: 'https://evil.example/x.jpg' },
  ]).run()
  return testDb
}

/** A store whose requests to the image host reach a local server instead, with their options unchanged. */
async function storeWithHost(listener: RequestListener) {
  server = createServer(listener)
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return createArtworkStore(dir, (input, init) => {
    requested.push(String(input))
    return fetch(String(input).replace(UPSTREAM, base), init)
  })
}

const sendJpeg: RequestListener = (_req, res) => {
  res.writeHead(200, { 'content-type': 'image/jpeg' }).end(JPEG)
}

/** A store with an answer that never touches the network. */
function storeWith(answer: () => Response | Promise<Response>) {
  return createArtworkStore(dir, async (input) => {
    requested.push(String(input))
    return answer()
  })
}

const jpegResponse = () => new Response(JPEG, { headers: { 'content-type': 'image/jpeg' } })

beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), 'ygo-artwork-')), 'card-artwork')
  db = createTestDb()
  requested = []
  clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(async () => {
  vi.restoreAllMocks()
  server?.closeAllConnections()
  server?.close()
  server = undefined
  rmSync(join(dir, '..'), { recursive: true, force: true })
})

describe('ensure', () => {
  it('fetches an artwork once, from the fixed host and path, and stores only the file', async () => {
    const store = await storeWithHost(sendJpeg)

    expect(await store.ensure(db, 7)).toBe(join(dir, '7.jpg'))
    expect(await store.ensure(db, 7)).toBe(join(dir, '7.jpg'))

    expect(requested).toEqual([`${UPSTREAM}/images/cards_cropped/7.jpg`])
    expect(readdirSync(dir)).toEqual(['7.jpg'])
    expect(readFileSync(join(dir, '7.jpg')).equals(JPEG)).toBe(true)
  })

  it.each([
    ['a PNG that the host calls a JPEG', PNG, 'image/jpeg', 'image/png'],
    ['a PNG', PNG, 'image/png', 'image/png'],
    ['a JPEG', JPEG, 'image/jpeg', 'image/jpeg'],
  ])('stores %s and sends it as what it is', async (_name, image, hostType, type) => {
    const store = storeWith(() => new Response(new Uint8Array(image), { headers: { 'content-type': hostType } }))
    const request = new IncomingMessage(new Socket())
    const event = createEvent(request, new ServerResponse(request))

    const sent = await sendImageFile(event, await store.ensure(db, 7), { type: artworkType, cacheControl: 'private' })

    expect(sent?.equals(image)).toBe(true)
    expect(event.node.res.getHeader('content-type')).toBe(type)
  })

  it.each([0, -1, 1.5, Number.NaN, Infinity, 999, 12345678901])('never asks the host for %s', async (id) => {
    const store = storeWith(jpegResponse)

    await expect(store.ensure(db, id)).rejects.toMatchObject({ code: 'unknown' })
    expect(requested).toEqual([])
  })

  it.each<[string, RequestListener]>([
    ['a redirect', (req, res) => {
      if (req.url?.startsWith('/images')) res.writeHead(302, { location: '/elsewhere.jpg' }).end()
      else sendJpeg(req, res)
    }],
    ['status 404', (_req, res) => res.writeHead(404, { 'content-type': 'image/jpeg' }).end(JPEG)],
    ['status 500', (_req, res) => res.writeHead(500, { 'content-type': 'image/jpeg' }).end(JPEG)],
    ['status 206', (_req, res) => res.writeHead(206, { 'content-type': 'image/jpeg' }).end(JPEG)],
    ['another type', (_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(JPEG)],
    ['no type', (_req, res) => res.writeHead(200).end(JPEG)],
    ['no image', (_req, res) => res.writeHead(200, { 'content-type': 'image/jpeg' }).end('<html></html>')],
    ['half a JPEG', (_req, res) => res.writeHead(200, { 'content-type': 'image/jpeg' }).end(JPEG.subarray(0, 2000))],
    ['half a PNG', (_req, res) => res.writeHead(200, { 'content-type': 'image/jpeg' }).end(PNG.subarray(0, 2000))],
    ['a JPEG that ends after its thumbnail', (_req, res) => res.writeHead(200, { 'content-type': 'image/jpeg' }).end(JPEG_HEAD)],
    ['an empty body', (_req, res) => res.writeHead(200, { 'content-type': 'image/jpeg' }).end()],
    ['more than 2 MB', (_req, res) => {
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': 3 * MB }).end(Buffer.concat([JPEG, Buffer.alloc(3 * MB - JPEG.length)]))
    }],
    ['a body cut off before its content-length', (_req, res) => {
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': JPEG.length + 1 })
      res.write(JPEG, () => res.destroy())
    }],
    ['a chunked body cut off', (_req, res) => {
      res.writeHead(200, { 'content-type': 'image/jpeg' })
      res.write(JPEG, () => res.destroy())
    }],
  ])('stores nothing after %s and waits before it tries again', async (_name, listener) => {
    const store = await storeWithHost(listener)

    await expect(store.ensure(db, 7)).rejects.toMatchObject({ code: 'unavailable' })
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])

    clock += 9 * 60_000
    await expect(store.ensure(db, 7)).rejects.toMatchObject({ code: 'unavailable' })
    expect(requested).toHaveLength(1)
  })

  it('stops reading an endless body without a content-length at 2 MB', async () => {
    let closed: Promise<void> | undefined
    const store = await storeWithHost((_req, res) => {
      closed = new Promise(resolve => res.on('close', resolve))
      res.writeHead(200, { 'content-type': 'image/jpeg' })
      res.write(JPEG)
      const more = () => {
        while (!res.destroyed && res.write(Buffer.alloc(64 * 1024)));
      }
      res.on('drain', more)
      more()
    })

    await expect(store.ensure(db, 7)).rejects.toThrow('larger than 2 MB')
    await closed
  })

  it.each<[string, RequestListener]>([
    ['headers', () => {}],
    ['body', (_req, res) => {
      res.writeHead(200, { 'content-type': 'image/jpeg' })
      const drip = setInterval(() => res.write(JPEG.subarray(0, 4)), 20)
      res.on('close', () => clearInterval(drip))
    }],
  ])('gives up after 10 seconds when the %s never finish', async (_name, listener) => {
    const realTimeout = AbortSignal.timeout.bind(AbortSignal)
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(150))
    const store = await storeWithHost(listener)

    await expect(store.ensure(db, 7)).rejects.toMatchObject({ code: 'unavailable' })
    expect(timeout).toHaveBeenCalledWith(10_000)
  })

  it('tries again after 10 minutes', async () => {
    let up = false
    const store = storeWith(() => up ? jpegResponse() : new Response('', { status: 503 }))

    await expect(store.ensure(db, 7)).rejects.toMatchObject({ code: 'unavailable' })
    up = true
    clock += 10 * 60_000
    await store.ensure(db, 7)

    expect(requested).toHaveLength(2)
    expect(readdirSync(dir)).toEqual(['7.jpg'])
  })

  it('leaves no temp file when the artwork can not be stored', async () => {
    const store = storeWith(() => {
      // A folder in the way, so the rename at the end fails.
      mkdirSync(join(dir, '7.jpg', 'x'), { recursive: true })
      return jpegResponse()
    })

    await expect(store.ensure(db, 7)).rejects.toMatchObject({ code: 'unavailable' })
    expect(readdirSync(dir)).toEqual(['7.jpg'])
  })

  it('removes temp files of a killed process, keeps artworks and files being written', async () => {
    await storeWith(jpegResponse).ensure(db, 7)
    writeFileSync(join(dir, '8-abc.tmp'), 'half')
    writeFileSync(join(dir, '9-abc.tmp'), 'half')
    const yesterday = new Date(Date.now() - 24 * 60 * 60_000)
    utimesSync(join(dir, '8-abc.tmp'), yesterday, yesterday)

    createArtworkStore(dir)

    expect(readdirSync(dir).sort()).toEqual(['7.jpg', '9-abc.tmp'])
  })

  it('accepts a JPEG with fill bytes before its markers', async () => {
    const filled = Buffer.concat([Buffer.from('ffd8ffffe10008ffd80000ffd9ffffffda0002', 'hex'), Buffer.alloc(100, 7), Buffer.from('ffd9', 'hex')])
    const store = storeWith(() => new Response(filled, { headers: { 'content-type': 'image/jpeg' } }))

    await store.ensure(db, 7)

    expect(readFileSync(join(dir, '7.jpg')).equals(filled)).toBe(true)
  })

  it('names the reason when no address of the host answers', async () => {
    const refused = Object.assign(new AggregateError([]), { code: 'ECONNREFUSED' })
    const store = storeWith(() => Promise.reject(new TypeError('fetch failed', { cause: refused })))

    await expect(store.ensure(db, 7)).rejects.toThrow('ECONNREFUSED')
  })

  it('shares one download between parallel requests, also a failing one', async () => {
    const store = storeWith(jpegResponse)
    await Promise.all(Array.from({ length: 10 }, () => store.ensure(db, 7)))
    expect(requested).toHaveLength(1)

    const failing = storeWith(() => new Response('', { status: 500 }))
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => failing.ensure(db, 8)))
    expect(results.every(result => result.status === 'rejected')).toBe(true)
    expect(requested).toHaveLength(2)
  })

  it('runs 2 downloads at a time, lets 20 wait and turns the next one away', async () => {
    const answers: (() => void)[] = []
    let open = 0
    let mostOpen = 0
    const store = storeWith(() => new Promise((resolve) => {
      open += 1
      mostOpen = Math.max(mostOpen, open)
      answers.push(() => {
        open -= 1
        resolve(jpegResponse())
      })
    }))
    // The gap between two starts has a test of its own.
    const passing = setInterval(() => (clock += 1000), 1)

    const accepted = Promise.all(Array.from({ length: 22 }, (_, index) => store.ensure(db, index + 1)))
    await expect(store.ensure(db, 23)).rejects.toMatchObject({ code: 'busy' })
    // Joining a download that is already accepted is always possible.
    const joined = store.ensure(db, 22)

    await vi.waitFor(() => expect(answers).toHaveLength(2))
    const answering = setInterval(() => answers.shift()?.(), 1)
    await Promise.all([accepted, joined])
    clearInterval(answering)
    clearInterval(passing)

    expect(mostOpen).toBe(2)
    expect(requested).toHaveLength(22)
    // Being turned away is not a failure to remember.
    const later = store.ensure(db, 23)
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    answers[0]!()
    await later
  })

  it('leaves 250 ms between two starts', async () => {
    vi.mocked(performance.now).mockRestore()
    const starts: number[] = []
    const store = storeWith(() => {
      starts.push(performance.now())
      return jpegResponse()
    })

    const begin = performance.now()
    await Promise.all([1, 2, 3].map(id => store.ensure(db, id)))

    // From the beginning, not from start to start: a busy machine can delay one.
    expect(starts[1]! - begin).toBeGreaterThan(240)
    expect(starts[2]! - begin).toBeGreaterThan(490)
  })
})

describe('copyArtworks', () => {
  /** Answers at once; every download moves the clock, so none waits for its start. */
  const copyStore = (answer: (id: number) => Response, stepMs = 1000) => createArtworkStore(dir, async (input) => {
    clock += stepMs
    requested.push(String(input))
    return answer(Number(/(\d+)\.jpg$/.exec(String(input))![1]))
  })

  it('copies the next missing artworks and tells where to go on', async () => {
    const store = copyStore(jpegResponse)
    await store.ensure(db, 2)

    const first = await copyArtworks(db, store, { limit: 3, after: 0 })
    expect(first).toEqual({ copied: [1, 3, 4], failed: [], next: 4, total: 41, missing: 37 })

    const second = await copyArtworks(db, store, { limit: 2, after: first.next! })
    expect(second).toEqual({ copied: [5, 6], failed: [], next: 6, total: 41, missing: 35 })

    // Not only the primary ones: the user can pick 101 for card 1 (ADR 0041).
    const last = await copyArtworks(db, store, { limit: 25, after: 39 })
    expect(last).toEqual({ copied: [40, 101], failed: [], next: null, total: 41, missing: 33 })
  })

  it('goes on after a single failure and reports it', async () => {
    const store = copyStore(id => id === 2 ? new Response('', { status: 404 }) : jpegResponse())

    const result = await copyArtworks(db, store, { limit: 3, after: 0 })

    expect(result).toMatchObject({ copied: [1, 3], failed: [{ id: 2, reason: expect.stringContaining('404') }], next: 3, missing: 39 })
  })

  it('stops after three failures in a row', async () => {
    const store = copyStore(id => id === 1 ? jpegResponse() : new Response('', { status: 503 }))

    const result = await copyArtworks(db, store, { limit: 25, after: 0 })

    expect(result.copied).toEqual([1])
    expect(result.failed.map(failure => failure.id)).toEqual([2, 3, 4])
    expect(result.next).toBe(4)
    expect(requested).toHaveLength(4)
  })

  it('stops after 20 seconds', async () => {
    const result = await copyArtworks(db, copyStore(jpegResponse, 9000), { limit: 25, after: 0 })

    expect(result).toMatchObject({ copied: [1, 2, 3], next: 3 })
  })
})
