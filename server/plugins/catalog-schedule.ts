import { useDb } from '../db'
import { describeCatalogRefresh, refreshCatalog } from '../utils/catalog-refresh'
import { startDailyUpdate } from '../utils/daily-update'

/** The daily catalog update, when NUXT_CATALOG_SYNC_TIME is set (ADR 0040). */
export default defineNitroPlugin((nitroApp) => {
  const stop = startDailyUpdate({
    tag: '[catalog]',
    variable: 'NUXT_CATALOG_SYNC_TIME',
    // Nitro turns an env value that looks like a number ("4") into one.
    setting: String(useRuntimeConfig().catalogSyncTime ?? ''),
    update: async () => describeCatalogRefresh(await refreshCatalog(useDb())),
  })
  nitroApp.hooks.hook('close', stop)
})
