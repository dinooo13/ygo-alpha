// Two things about drawn printings that only a comment would tell otherwise
// (ADR 0038).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CARD_ASSET_BASE, PRINTING_CARD_VERSION } from '~/utils/printing-card/version'

const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> }

// Everything a drawing depends on besides the card's data, which is part of
// its cache key.
const DRAWN_WITH = { version: 1, hash: '3829f0ac3fa9b06b' }

describe('drawn printings', () => {
  it('raises PRINTING_CARD_VERSION when the picture can change', () => {
    const hash = createHash('sha256')
      .update(`${dependencies['yugioh-card']} ${dependencies.leafer}`)
      .update(['printing-card/renderer', 'printing-card/extended-drawing', 'printing-card/hieroglyphs', 'printing-card/size', 'card-effect/geometry'].map(name => readFileSync(`app/utils/${name}.ts`, 'utf8')).join(''))
      .update(readFileSync(join('public', CARD_ASSET_BASE, 'manifest.json')))
      .digest('hex')
      .slice(0, 16)

    expect(
      { version: PRINTING_CARD_VERSION, hash },
      'The library, the assets or the drawing code changed. If drawn cards look different now, raise PRINTING_CARD_VERSION (browsers keep drawn cards per version). Then update DRAWN_WITH.',
    ).toEqual(DRAWN_WITH)
  })

  it('uses the same copy of leafer as the library', () => {
    // renderer.ts sets options on leafer's globals; with a second copy the
    // library would not see them.
    const lockfile = readFileSync('pnpm-lock.yaml', 'utf8')
    const versions = (name: string) => [...new Set([...lockfile.matchAll(new RegExp(`^ {2}'?${name}@([\\d.]+)`, 'gm'))].map(match => match[1]))]

    expect(versions('leafer')).toEqual([dependencies.leafer])
    expect(versions('@leafer-ui/core')).toHaveLength(1)
  })
})
