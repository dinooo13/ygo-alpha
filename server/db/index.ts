import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import * as schema from './schema'

let sqlite: Database.Database | undefined
let dbInstance: ReturnType<typeof openDb> | undefined

export function resolveDbPath(): string {
  const config = useRuntimeConfig()
  const dbFilePath = config.dbFilePath || './data/app.db'
  return resolve(dbFilePath)
}

/** Opens a database file for the app (or a command, server/commands). */
export function openDb(path: string, options?: Database.Options) {
  const client = new Database(path, options)
  client.pragma('journal_mode = WAL')
  return drizzle(client, { schema })
}

/**
 * Singleton Drizzle client backed by better-sqlite3.
 * The containing directory is created on first access if missing.
 */
export function useDb() {
  if (!dbInstance) {
    const dbPath = resolveDbPath()
    mkdirSync(dirname(dbPath), { recursive: true })
    dbInstance = openDb(dbPath)
    sqlite = dbInstance.$client
  }
  return dbInstance
}

export function useSqlite() {
  if (!sqlite) {
    useDb()
  }
  return sqlite!
}
