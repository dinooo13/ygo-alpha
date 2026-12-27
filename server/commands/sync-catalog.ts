import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { openDb } from '../db'
import { describeCatalogRefresh, refreshCatalog } from '../utils/catalog-refresh'

// `sync-catalog` in the Docker image: updates the catalog by hand, without the
// admin token (ADR 0040). It runs next to the server, in a process of its own.
//
// Bundled by esbuild (nuxt.config.ts), not by Nitro: nothing it imports may
// rely on Nitro's globals or auto-imports (`useRuntimeConfig`, `$fetch`, …).

async function main() {
  const path = resolve(process.env.NUXT_DB_FILE_PATH || './data/app.db')
  // The server creates the database and its tables when it starts.
  const db = existsSync(path) ? openDb(path) : undefined
  if (!db?.$client.prepare('SELECT 1 FROM sqlite_master WHERE name = \'catalog_sync\'').get()) {
    throw new Error(`${path} is not set up yet. Start the app, then try again in a moment.`)
  }
  console.log('Updating the card catalog. This takes a moment …')
  const result = await refreshCatalog(db)
  console.log(`Done: ${describeCatalogRefresh(result)}`)
  // The cards are in, but half of the update is missing.
  if (result.translations.status === 'error') {
    process.exitCode = 1
  }
}

main().catch((error: unknown) => {
  console.error(`The catalog was not updated: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
