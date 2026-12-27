import { useDb } from '../../db'
import { syncCardTranslations } from '../../utils/card-translations-sync'
import { withCatalogSyncLock } from '../../utils/catalog-sync-lock'

export default defineTask({
  meta: {
    name: 'catalog:sync-translations',
    description: 'Imports German card names and texts from the ygoresources card-history repo; skipped when the repo is unchanged (ADR 0015).',
  },
  async run() {
    const db = useDb()
    const result = await withCatalogSyncLock(db, () => syncCardTranslations(db))
    return { result }
  },
})
