import type { useDb } from '../db'
import { withUpdateLock } from './update-lock'

/**
 * Runs a catalog update while holding the update lock, or refuses with 409
 * `catalog_sync_running` while another one holds it (ADR 0040).
 */
export async function withCatalogSyncLock<T>(db: ReturnType<typeof useDb>, update: () => Promise<T>): Promise<T> {
  return await withUpdateLock(db, {
    suffix: '.sync-lock',
    code: 'catalog_sync_running',
    message: 'A catalog update is already running',
  }, update)
}
