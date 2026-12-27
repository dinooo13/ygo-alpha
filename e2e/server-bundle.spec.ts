import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

// Printings are drawn in the browser only (ADR 0038): the built server has
// nothing of the drawing library and no canvas addon, and the service worker
// doesn't fetch the library or the card assets ahead of time.

const OUTPUT = fileURLToPath(new URL('../.output', import.meta.url))

function files(dir: string): string[] {
  return readdirSync(`${OUTPUT}/${dir}`, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory())
    .map(entry => `${entry.parentPath}/${entry.name}`)
}

test('the server bundle has nothing of the drawing library', () => {
  const server = files('server')
  expect(server.length).toBeGreaterThan(0)
  // Nitro copies the package.json of every dependency, used or not.
  const modules = server.filter(file => !file.endsWith('/package.json'))
  expect(modules.filter(file => /yugioh-card|leafer|fontkit/.test(file))).toEqual([])
  expect(server.filter(file => file.endsWith('.node')).map(file => file.split('/').at(-1))).toEqual(['better_sqlite3.node'])

  const code = server.filter(file => /\.m?js$/.test(file) && !file.includes('/node_modules/'))
  expect(code.filter(file => /BackgroundRunner|leafer/i.test(readFileSync(file, 'utf8')))).toEqual([])
})

test('the service worker does not precache the drawing library or the card assets', () => {
  const library = files('public/_nuxt').filter(file => file.endsWith('.js') && readFileSync(file, 'utf8').includes('CardReadyError'))
  expect(library).toHaveLength(1)
  expect(library[0]).toContain('/_nuxt/on-demand/')

  const worker = readFileSync(`${OUTPUT}/public/sw.js`, 'utf8')
  expect(worker).toContain('icon.svg')
  expect(worker).not.toContain('on-demand/')
  expect(worker).not.toContain('card-assets/')
})
