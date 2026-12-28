import type { CardPrice } from '~~/shared/card-price'

/** Cardmarket prices as text (ADR 0043): "0,78 €", or "ab 0,78 €" for the lowest of several. */
export function useCardPrice() {
  const { t, n } = useI18n()

  function priceText({ cents, from }: Pick<CardPrice, 'cents' | 'from'>): string {
    const price = n(cents / 100, 'euro')
    return from ? t('inventory.price.from', { price }) : price
  }

  return { priceText }
}
