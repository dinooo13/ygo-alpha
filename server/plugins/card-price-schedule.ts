import { useDb } from '../db'
import { describeCardPriceRefresh, refreshCardPrices } from '../utils/card-price-refresh'
import { cardPricesSetting } from '../utils/card-prices'
import { startDailyUpdate } from '../utils/daily-update'

/** The daily price update, when NUXT_CARD_PRICES_TIME is set (ADR 0043). */
export default defineNitroPlugin((nitroApp) => {
  // The E2E catalog comes with made-up prices; nothing is fetched for it.
  if (String(useRuntimeConfig().e2eSeedCatalog) === '1') {
    return
  }
  const stop = startDailyUpdate({
    tag: '[prices]',
    variable: 'NUXT_CARD_PRICES_TIME',
    setting: cardPricesSetting(),
    update: async () => describeCardPriceRefresh(await refreshCardPrices(useDb())),
  })
  nitroApp.hooks.hook('close', stop)
})
