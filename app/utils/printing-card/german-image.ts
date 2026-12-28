// The German list image of an artwork (ADR 0042). `pnpm images:german` runs
// this and the renderer in a browser of its own; the app never loads it.

import { GERMAN_IMAGE_HEIGHT, GERMAN_IMAGE_WIDTH } from '~~/shared/german-image'
import type { GermanImageCard } from '~~/shared/german-image'
import { hash, toPrintingCardData } from './data'
import type { PrintingCardData } from './data'
import { PRINTING_CARD_VERSION } from './version'

export const GERMAN_IMAGE_FORMAT = { width: GERMAN_IMAGE_WIDTH, height: GERMAN_IMAGE_HEIGHT, quality: 0.7 }

/** Looks up i18n keys in a message file, without vue-i18n: the labels on a card are plain words. */
export function labelsFrom(messages: object): (key: string) => string | null {
  return (key) => {
    let entry: unknown = messages
    for (const part of key.split('.')) {
      entry = (entry as Record<string, unknown> | undefined)?.[part]
    }
    return typeof entry === 'string' ? entry : null
  }
}

export interface GermanImage {
  /** Changes with everything that is drawn, so an outdated image is noticed. */
  key: string
  data: PrintingCardData
}

/**
 * What to draw for one of the card's artworks, with the German labels; null for
 * a card without German data and one we can't draw.
 */
export function germanImage(source: GermanImageCard, artworkId: number, label: (key: string) => string | null): GermanImage | null {
  if (!source.card.nameDe) {
    return null
  }
  const data = toPrintingCardData(source, { setCode: '', artworkId, locale: 'de', label })
  return data && { key: `${PRINTING_CARD_VERSION}-${hash(JSON.stringify([GERMAN_IMAGE_FORMAT, data]))}`, data }
}
