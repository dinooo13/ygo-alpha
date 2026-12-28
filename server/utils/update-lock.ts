import Database from 'better-sqlite3'
import { createError } from 'h3'
import type { useDb } from '../db'

type Db = ReturnType<typeof useDb>

export interface UpdateLock {
  /** The lock file is the database's name with this at the end. */
  suffix: string
  /** Error code and text of a refused update. */
  code: string
  message: string
}

/**
 * Runs an update while holding its lock, or refuses with 409 while another
 * one holds it (ADR 0040).
 *
 * The lock is an exclusive SQLite lock on an empty file next to the database,
 * so it also covers another process on the same database. The operating system
 * drops it when its process ends, however that happens: an update that was
 * killed never blocks the next one. The file itself stays and means nothing.
 */
export async function withUpdateLock<T>(db: Db, lock: UpdateLock, update: () => Promise<T>): Promise<T> {
  const held = acquireLock(db.$client, lock)
  try {
    return await update()
  }
  finally {
    held.close()
  }
}

function acquireLock(database: Database.Database, { suffix, code, message }: UpdateLock): Database.Database {
  // An in-memory database (tests) has no other process to keep out.
  // The short wait settles a tie: without it, two that start at the same
  // instant can refuse each other.
  const lock = new Database(database.memory ? ':memory:' : `${database.name}${suffix}`, { timeout: 100 })
  try {
    lock.exec('BEGIN EXCLUSIVE')
    return lock
  }
  catch (error) {
    lock.close()
    if (error instanceof Database.SqliteError && error.code === 'SQLITE_BUSY') {
      throw createError({ statusCode: 409, statusMessage: message, data: { code } })
    }
    throw error
  }
}
