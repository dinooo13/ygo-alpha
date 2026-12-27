import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CatalogRefreshResult } from '../../server/utils/catalog-refresh'
import { nextOccurrence, parseTimeOfDay, startCatalogSchedule } from '../../server/utils/catalog-schedule'

const HOUR = 3_600_000
const result = { cardCount: 14, translations: { status: 'success', rows: 9 } } as CatalogRefreshResult

describe('parseTimeOfDay', () => {
  it.each([
    ['04:00', { hour: 4, minute: 0 }],
    ['4:05', { hour: 4, minute: 5 }],
    [' 23:59 ', { hour: 23, minute: 59 }],
    ['24:00', null],
    ['04:60', null],
    ['4', null],
    ['04:00:00', null],
    ['daily', null],
  ])('reads %j', (value, time) => {
    expect(parseTimeOfDay(value)).toEqual(time)
  })
})

describe('nextOccurrence', () => {
  it('is later today, or tomorrow once the time has come', () => {
    const time = { hour: 4, minute: 0 }
    expect(nextOccurrence(time, new Date(2026, 11, 31, 3, 59))).toEqual(new Date(2026, 11, 31, 4, 0))
    expect(nextOccurrence(time, new Date(2026, 11, 31, 4, 0))).toEqual(new Date(2027, 0, 1, 4, 0))
  })
})

describe('startCatalogSchedule', () => {
  let stop = () => {}

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 5, 10, 22, 30) })
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('updates once a day at the set time and logs the result', async () => {
    const update = vi.fn(async () => result)
    stop = startCatalogSchedule('04:00', update)

    await vi.advanceTimersByTimeAsync(5.4 * HOUR)
    expect(update).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(0.1 * HOUR)
    expect(update).toHaveBeenCalledOnce()
    expect(console.log).toHaveBeenLastCalledWith('[catalog] Automatic update finished: 14 cards and 9 German card texts synced')
    await vi.advanceTimersByTimeAsync(23.9 * HOUR)
    expect(update).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(0.1 * HOUR)
    expect(update).toHaveBeenCalledTimes(2)
  })

  it('logs a failed update and tries again the next day', async () => {
    const update = vi.fn(async (): Promise<CatalogRefreshResult> => {
      throw new Error('YGOPRODeck down')
    })
    stop = startCatalogSchedule('04:00', update)

    await vi.advanceTimersByTimeAsync(6 * HOUR)
    expect(update).toHaveBeenCalledOnce()
    expect(console.error).toHaveBeenCalledWith('[catalog] Automatic update failed: YGOPRODeck down')
    await vi.advanceTimersByTimeAsync(24 * HOUR)
    expect(update).toHaveBeenCalledTimes(2)
  })

  it('is off without a time, silently', async () => {
    const update = vi.fn(async () => result)
    stop = startCatalogSchedule('', update)
    await vi.advanceTimersByTimeAsync(48 * HOUR)
    expect(update).not.toHaveBeenCalled()
    expect(console.log).not.toHaveBeenCalled()
    expect(console.error).not.toHaveBeenCalled()
  })

  it('reports an invalid time and stays off', async () => {
    const update = vi.fn(async () => result)
    stop = startCatalogSchedule('25:00', update)
    await vi.advanceTimersByTimeAsync(48 * HOUR)
    expect(update).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('NUXT_CATALOG_SYNC_TIME is "25:00"'))
  })
})
