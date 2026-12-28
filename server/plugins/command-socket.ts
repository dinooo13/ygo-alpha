import { rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { useDb } from '../db'
import { describeCardPriceRefresh, refreshCardPrices } from '../utils/card-price-refresh'
import { cardPricesSetting } from '../utils/card-prices'
import { describeCatalogRefresh, refreshCatalog } from '../utils/catalog-refresh'
import { parseTimeOfDay } from '../utils/daily-update'

/** Each does its work and says how it went; one that throws has failed. */
const COMMANDS: Record<string, () => Promise<{ ok: boolean, message: string }>> = {
  '/sync-catalog': async () => {
    const result = await refreshCatalog(useDb())
    // The cards are in, but half of the update may be missing.
    return { ok: result.translations.status !== 'error', message: describeCatalogRefresh(result) }
  },
  '/sync-prices': async () => {
    if (!parseTimeOfDay(cardPricesSetting())) {
      return { ok: false, message: 'card prices are off. Set NUXT_CARD_PRICES_TIME to a time like 05:00 and restart the app.' }
    }
    return { ok: true, message: describeCardPriceRefresh(await refreshCardPrices(useDb())) }
  },
}

/**
 * Takes the commands of the Docker image (scripts/app-command.mjs) on a Unix
 * socket, so the server does the work and stays the only process that writes
 * the database (ADR 0040). Only the app's own user and root can connect, and
 * only inside the container: no admin token needed. The Dockerfile sets
 * YGO_ALPHA_COMMAND_SOCKET; without it there is no socket.
 */
export default defineNitroPlugin((nitroApp) => {
  const path = process.env.YGO_ALPHA_COMMAND_SOCKET
  if (!path) {
    return
  }

  const server = createServer(async (request, response) => {
    const command = request.method === 'POST' ? COMMANDS[request.url ?? ''] : undefined
    if (!command) {
      response.writeHead(404).end('Unknown command')
      return
    }
    try {
      const { ok, message } = await command()
      response.writeHead(ok ? 200 : 500).end(message)
    }
    catch (error) {
      response.writeHead(500).end(error instanceof Error ? error.message : String(error))
    }
  })
  server.on('error', error => console.error(`[commands] sync-catalog and sync-prices are not available: ${error.message}`))
  // A server that was killed leaves its socket file behind.
  rmSync(path, { force: true })
  server.listen(path)
  nitroApp.hooks.hook('close', () => {
    server.close()
  })
})
