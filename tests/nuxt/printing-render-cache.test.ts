// The browser cache of drawn printings (ADR 0038), on an in-memory Cache API.
import { Blob } from 'node:buffer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_DRAWINGS, readDrawing, storeDrawing } from '~/utils/printing-card/render-cache'
import { PRINTING_CARD_VERSION } from '~/utils/printing-card/version'

const NAME = `ygo-printing-cards-v${PRINTING_CARD_VERSION}`

function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>()
  const state = { putError: null as Error | null }
  const api = {
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>()
      stores.set(name, store)
      return {
        match: async (key: string) => store.get(key)?.clone(),
        put: async (key: string, response: Response) => {
          if (state.putError) {
            throw state.putError
          }
          store.delete(key)
          store.set(key, response)
        },
        keys: async () => [...store.keys()],
        delete: async (key: string) => store.delete(key),
      }
    },
  }
  return { api, stores, state }
}

// Node's Blob, as its Response doesn't know happy-dom's.
const drawing = () => new Blob(['card'], { type: 'image/webp' }) as globalThis.Blob

describe('the cache of drawn printings', () => {
  let fake: ReturnType<typeof fakeCaches>

  beforeEach(() => {
    fake = fakeCaches()
    vi.stubGlobal('caches', fake.api)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('gives back what was stored, with its type', async () => {
    expect(await readDrawing('/a')).toBeNull()

    await storeDrawing('/a', drawing())

    const hit = await readDrawing('/a')
    expect(hit?.type).toBe('image/webp')
    expect(await hit?.text()).toBe('card')
    expect(await readDrawing('/b')).toBeNull()
  })

  it('keeps a limited number and drops the oldest first', async () => {
    for (let i = 0; i < MAX_DRAWINGS + 2; i++) {
      await storeDrawing(`/${i}`, drawing())
    }

    expect(fake.stores.get(NAME)?.size).toBe(MAX_DRAWINGS)
    expect(await readDrawing('/1')).toBeNull()
    expect(await readDrawing('/2')).not.toBeNull()
    expect(await readDrawing(`/${MAX_DRAWINGS + 1}`)).not.toBeNull()
  })

  it('deletes the caches of older versions, and only those', async () => {
    const newer = `ygo-printing-cards-v${PRINTING_CARD_VERSION + 1}`
    await fake.api.open('ygo-printing-cards-v0')
    await fake.api.open(newer)
    await fake.api.open('workbox-precache')

    await storeDrawing('/a', drawing())

    expect([...fake.stores.keys()].sort()).toEqual(['workbox-precache', NAME, newer])
  })

  it('keeps the pictures of the effects apart, with their own limit (ADR 0045)', async () => {
    await storeDrawing('/a', drawing())
    for (let i = 0; i < MAX_DRAWINGS; i++) {
      await storeDrawing(`/effect-${i}`, drawing(), 'effects')
    }

    expect(await readDrawing('/a')).not.toBeNull()
    expect(await readDrawing('/a', 'effects')).toBeNull()
    expect(await readDrawing('/effect-0', 'effects')).toBeNull()
    expect(await readDrawing(`/effect-${MAX_DRAWINGS - 1}`, 'effects')).not.toBeNull()
  })

  it('starts over when the storage is full', async () => {
    await storeDrawing('/a', drawing())
    fake.state.putError = new DOMException('full', 'QuotaExceededError')

    await storeDrawing('/b', drawing())

    expect(fake.stores.has(NAME)).toBe(false)
  })

  it('does nothing without a Cache API (plain HTTP)', async () => {
    vi.stubGlobal('caches', undefined)

    await expect(storeDrawing('/a', drawing())).resolves.toBeUndefined()
    expect(await readDrawing('/a')).toBeNull()
  })
})
