// vue-i18n options (ADR 0014). Messages live in i18n/locales/<locale>/*.json
// and are lazy-loaded by @nuxtjs/i18n; this file only holds what JSON can't:
// the fallback and the named number/date formats for `n()` and `d()`.
const dateTime = {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
} as const

const date = {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
} as const

// "Fr., 18:40" / "Fri 18:40", for times within the next week.
const weekdayTime = {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
} as const

// "03.01., 18:40" / "Jan 3, 18:40", for times further away.
const dayMonthTime = {
  de: { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  en: { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
} as const

const integer = {
  maximumFractionDigits: 0,
} as const

const percent = {
  style: 'percent',
  maximumFractionDigits: 0,
} as const

const euro = {
  style: 'currency',
  currency: 'EUR',
} as const

export default defineI18nConfig(() => ({
  fallbackLocale: 'de',
  datetimeFormats: {
    de: { dateTime, date, weekdayTime, dayMonthTime: dayMonthTime.de },
    en: { dateTime, date, weekdayTime, dayMonthTime: dayMonthTime.en },
  },
  numberFormats: {
    de: { integer, percent, euro },
    en: { integer, percent, euro },
  },
}))
