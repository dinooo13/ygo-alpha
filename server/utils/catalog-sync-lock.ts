import { chownSync, statSync } from 'node:fs'
import Database from 'better-sqlite3'
import { createError } from 'h3'
import type { useDb } from '../db'

type Db = ReturnType<typeof useDb>

/**
 * Runs a catalog update while holding the update lock, or refuses with 409
 * `catalog_sync_running` while another one holds it (ADR 0040).
 *
 * The lock is an exclusive SQLite lock on an empty file next to the database,
 * so it also covers other processes (`sync-catalog`). The operating system
 * drops it when its process ends, however that happens: an update that was
 * killed never blocks the next one. The file itself stays and means nothing.
 */
export async function withCatalogSyncLock<T>(db: Db, update: () => Promise<T>): Promise<T> {
  const lock = acquireLock(db.$client)
  try {
    return await update()
  }
  finally {
    lock.close()
  }
}

function acquireLock(database: Database.Database): Database.Database {
  // An in-memory database (tests) has no other process to keep out.
  const lock = new Database(database.memory ? ':memory:' : `${database.name}.sync-lock`, { timeout: 0 })
  try {
    // Started as root (`docker exec -u root`), the file must stay usable for
    // the app's own user.
    if (!database.memory && process.getuid?.() === 0) {
      const { uid, gid } = statSync(database.name)
      chownSync(lock.name, uid, gid)
    }
    lock.exec('BEGIN EXCLUSIVE')
    return lock
  }
  catch (error) {
    lock.close()
    if (error instanceof Database.SqliteError && error.code === 'SQLITE_BUSY') {
      throw createError({
        statusCode: 409,
        statusMessage: 'A catalog update is already running',
        data: { code: 'catalog_sync_running' },
      })
    }
    throw error
  }
}
