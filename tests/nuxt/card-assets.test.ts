// The committed card assets (ADR 0038): what `pnpm assets:cards` wrote, and
// every file the drawing library asks for. It requests invisible images too.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CARD_ASSET_BASE } from '~/utils/printing-card/version'

const ROOT = join('public', CARD_ASSET_BASE)

interface ManifestFile { path: string, bytes: number, sha256: string }
const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8')) as { files: ManifestFile[] }
const files = readdirSync(join(ROOT, 'yugioh'), { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => `${entry.parentPath.split('/').at(-1)}/${entry.name}`)

const pendulum = ['normal', 'effect', 'ritual', 'fusion', 'synchro', 'xyz']
const attributes = ['dark', 'light', 'earth', 'water', 'fire', 'wind', 'divine', 'spell', 'trap']
const directions = ['up', 'right-up', 'right', 'right-down', 'down', 'left-down', 'left', 'left-up']

describe('card assets', () => {
  it('has every image the library requests', () => {
    expect(files).toEqual(expect.arrayContaining([
      ...[...pendulum, 'link', 'spell', 'trap', ...pendulum.map(name => `${name}-pendulum`), 'mask', 'mask-pendulum'].map(name => `image/card-${name}.webp`),
      ...attributes.flatMap(name => [`image/attribute-${name}-en.webp`, `image/attribute-${name}-de.webp`]),
      ...['continuous', 'counter', 'equip', 'field', 'quick-play', 'ritual'].map(name => `image/icon-${name}.webp`),
      ...directions.flatMap(name => [`image/arrow-${name}-on.webp`, `image/arrow-${name}-off.webp`]),
      ...['level', 'rank', 'attribute-rare', 'twentieth'].map(name => `image/${name}.webp`),
      'image/atk-def.svg',
      'image/atk-link.svg',
    ]))
  })

  it('matches the manifest file by file', () => {
    expect(files.sort()).toEqual(manifest.files.map(file => file.path).sort())
    for (const file of manifest.files) {
      const data = readFileSync(join(ROOT, 'yugioh', file.path))
      expect(data.length, file.path).toBe(file.bytes)
      expect(createHash('sha256').update(data).digest('hex'), file.path).toBe(file.sha256)
    }
  })

  it('stays under 1.5 MB', () => {
    expect(manifest.files.reduce((sum, file) => sum + file.bytes, 0)).toBeLessThan(1.5 * 1024 * 1024)
  })

  it('lists exactly the shipped fonts: a listed font that is missing fails the drawing', () => {
    const listed = JSON.parse(readFileSync(join(ROOT, 'yugioh/font/font-list.json'), 'utf8')) as string[]
    expect(listed.map(name => `font/${name}.woff2`).sort()).toEqual(files.filter(file => file.endsWith('.woff2')).sort())
  })
})
