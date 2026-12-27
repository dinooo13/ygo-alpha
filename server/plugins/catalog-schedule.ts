import { useDb } from '../db'
import { refreshCatalog } from '../utils/catalog-refresh'
import { startCatalogSchedule } from '../utils/catalog-schedule'

/** The daily catalog update, when NUXT_CATALOG_SYNC_TIME is set (ADR 0040). */
export default defineNitroPlugin((nitroApp) => {
  // Nitro turns an env value that looks like a number ("4") into one.
  const setting = String(useRuntimeConfig().catalogSyncTime ?? '')
  const stop = startCatalogSchedule(setting, () => refreshCatalog(useDb()))
  nitroApp.hooks.hook('close', stop)
})
