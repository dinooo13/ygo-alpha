import { rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { useDb } from '../db'
import { describeCatalogRefresh, refreshCatalog } from '../utils/catalog-refresh'

/**
 * Takes the commands of the Docker image (scripts/sync-catalog.mjs) on a Unix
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
    if (request.method !== 'POST' || request.url !== '/sync-catalog') {
      response.writeHead(404).end('Unknown command')
      return
    }
    try {
      const result = await refreshCatalog(useDb())
      // The cards are in, but half of the update may be missing.
      response.writeHead(result.translations.status === 'error' ? 500 : 200).end(describeCatalogRefresh(result))
    }
    catch (error) {
      response.writeHead(500).end(error instanceof Error ? error.message : String(error))
    }
  })
  server.on('error', error => console.error(`[catalog] sync-catalog is not available: ${error.message}`))
  // A server that was killed leaves its socket file behind.
  rmSync(path, { force: true })
  server.listen(path)
  nitroApp.hooks.hook('close', () => {
    server.close()
  })
})
