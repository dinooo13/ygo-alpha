import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as schema from '../../server/db/schema'
import { refreshCatalog } from '../../server/utils/catalog-refresh'
import { potOfGreedFixture } from './fixtures/ygoprodeck-cards'

const openDb = (path: string) => drizzle(new Database(path), { schema })

const REFUSED = { statusCode: 409, message: 'A catalog update is already running' }

// ADR 0040: one update at a time, whichever connection or process started it.
describe('the catalog update lock', () => {
  let dir: string
  let path: string
  const translations = {
    deps: {
      async fetchHeadSha(): Promise<string> {
        throw new Error('no German card data in this test')
      },
      async fetchTarball(): Promise<never> {
        throw new Error('not reached')
      },
    },
  }

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    dir = mkdtempSync(join(tmpdir(), 'ygo-sync-lock-'))
    path = join(dir, 'app.db')
    migrate(openDb(path), { migrationsFolder: './server/db/migrations' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true })
  })

  it('refuses a second update until the first is done, also after a failed one', async () => {
    let finish!: () => void
    const fetched = new Promise<void>(resolve => finish = resolve)
    const secondFetch = vi.fn(async () => [potOfGreedFixture])

    const first = refreshCatalog(openDb(path), {
      translations,
      async fetchAllCards() {
        await fetched
        throw new Error('YGOPRODeck down')
      },
    })
    await expect(refreshCatalog(openDb(path), { translations, fetchAllCards: secondFetch })).rejects.toMatchObject(REFUSED)
    expect(secondFetch).not.toHaveBeenCalled()

    finish()
    await expect(first).rejects.toThrow('YGOPRODeck down')
    await expect(refreshCatalog(openDb(path), { translations, fetchAllCards: secondFetch })).resolves.toMatchObject({ cardCount: 1 })
  })

  it('refuses an update while another process runs one, and frees the lock when that is killed', async () => {
    const holder = spawn(process.execPath, ['-e', `
      const lock = new (require(process.argv[1]))(process.argv[2])
      lock.exec('BEGIN EXCLUSIVE')
      console.log('held')
      setInterval(() => {}, 1000)
    `, createRequire(import.meta.url).resolve('better-sqlite3'), `${path}.sync-lock`])
    const update = () => refreshCatalog(openDb(path), { translations, fetchAllCards: async () => [potOfGreedFixture] })
    try {
      await new Promise(resolve => holder.stdout.once('data', resolve))
      await expect(update()).rejects.toMatchObject(REFUSED)
    }
    finally {
      holder.kill('SIGKILL')
      await new Promise(resolve => holder.once('exit', resolve))
    }
    await expect(update()).resolves.toMatchObject({ cardCount: 1 })
  })
})
