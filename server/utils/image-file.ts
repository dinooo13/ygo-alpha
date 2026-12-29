// Card images we keep as files next to the database: the artworks (ADR 0038)
// and the drawn German list images (ADR 0042).
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { H3Event } from 'h3'
import { getRequestHeader, setResponseHeader, setResponseHeaders, setResponseStatus } from 'h3'

/** Far longer than a write takes, so another process's temp file is safe. */
const ABANDONED_AFTER_MS = 60 * 60_000

/** Writes the file so that it only ever appears complete, by a rename. Makes the folder if needed. */
export async function writeImageFile(path: string, image: Buffer): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}-${randomUUID()}.tmp`
  try {
    await writeFile(temp, image, { flag: 'wx', flush: true })
    await rename(temp, path)
  }
  catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

/** Deletes temp files left behind by a process that was killed while writing. */
export function removeAbandonedFiles(dir: string): void {
  for (const name of (existsSync(dir) ? readdirSync(dir) : []).filter(name => name.endsWith('.tmp'))) {
    const written = statSync(join(dir, name), { throwIfNoEntry: false })
    if (written && Date.now() - written.mtimeMs > ABANDONED_AFTER_MS) {
      rmSync(join(dir, name), { force: true })
    }
  }
}

/** Answers with the file, or with 304 when the browser already has it. Throws when it can't be read. */
export async function sendImageFile(event: H3Event, path: string, { type, cacheControl }: { type: string | ((image: Buffer) => string), cacheControl: string }): Promise<Buffer | null> {
  const { size, mtimeMs } = await stat(path)
  const etag = `"${size.toString(16)}-${Math.floor(mtimeMs).toString(16)}"`
  const known = getRequestHeader(event, 'if-none-match')?.split(',').map(tag => tag.trim().replace(/^W\//, ''))
  // Read before the headers are set, so an error is never sent as cacheable.
  const image = known?.includes(etag) ? null : await readFile(path)
  setResponseHeaders(event, { 'etag': etag, 'cache-control': cacheControl })
  if (!image) {
    setResponseStatus(event, 304)
    return null
  }

  setResponseHeader(event, 'content-type', typeof type === 'string' ? type : type(image))
  return image
}
