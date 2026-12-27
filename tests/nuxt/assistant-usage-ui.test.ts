// The usage budget on the client (#203): the meter and the blocked text, and
// when `useAssistantUsage` asks the server again. How the thread, composer
// and start page react: assistant-chat-thread, -composer and -page tests.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import UsageMeter from '~/components/assistant/UsageMeter.vue'
import UsageNotice from '~/components/assistant/UsageNotice.vue'
import type { AssistantUsage } from '~~/shared/assistant-chat'
import { blockedBudget, usageBudget } from './fixtures/assistant-ui'
import { setTestLocale } from './fixtures/locale'

// A Friday, local time (the fixtures' times are local too).
const NOW = new Date('2027-01-01T12:00:00')
const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** Intl writes a no-break space before "%" and in some dates. */
function plain(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(NOW)
})

afterEach(async () => {
  vi.useRealTimers()
  await setTestLocale('de')
  vi.unstubAllGlobals()
  clearNuxtState('assistant-usage')
  document.body.innerHTML = ''
})

enableAutoUnmount(afterEach)

describe('AssistantUsageMeter', () => {
  async function mountMeter(usage: AssistantUsage | null) {
    return mountSuspended(UsageMeter, { props: { usage }, attachTo: document.body })
  }

  async function openedText(usage: AssistantUsage) {
    const component = await mountMeter(usage)
    await component.find('button').trigger('click')
    await flushPromises()
    return {
      component,
      rows: [...document.querySelectorAll('[data-testid="assistant-usage-windows"] li')].map(row => plain([...row.querySelectorAll('span, p:last-child')].map(part => part.textContent).join(' '))),
    }
  }

  it.each([
    ['before the first answer', null],
    ['without a budget', { limited: false, windows: [], blocked: false, blockedUntil: null }],
  ])('shows nothing %s', async (_label, usage) => {
    expect((await mountMeter(usage)).find('button').exists()).toBe(false)
  })

  it('shows the fullest window, the shorter one on a tie', async () => {
    const component = await mountMeter(usageBudget())
    const button = component.find('button')
    expect(plain(button.text())).toBe('23 %')
    expect(plain(button.attributes('aria-label')!)).toBe('Nutzung (5 Stunden): 23 %')

    const [five, week, month] = usageBudget().windows
    await component.setProps({ usage: usageBudget({ windows: [five!, { ...week!, percent: 60 }, { ...month!, percent: 60 }] }) })
    expect(plain(component.find('button').attributes('aria-label')!)).toBe('Nutzung (Woche): 60 %')
  })

  it.each([
    [0, false, null],
    [74, false, 'text-primary'],
    [75, false, 'text-warning'],
    [99, false, 'text-warning'],
    [100, true, 'text-error'],
  ])('draws %i %% (used up: %s) as %s', async (percent, exhausted, tone) => {
    const component = await mountMeter(usageBudget({ windows: [{ key: '5h', percent, exhausted, resetsAt: null }] }))
    const arc = component.findAll('circle')[1]
    if (tone === null) {
      expect(arc).toBeUndefined()
      return
    }
    expect(arc!.attributes('stroke-dasharray')).toBe(`${percent} 100`)
    expect(arc!.classes()).toContain(tone)
  })

  it('lists every window with its share and reset time, and asks for fresh numbers', async () => {
    const { component, rows } = await openedText(usageBudget())
    expect(rows).toEqual([
      '5 Stunden 23 % erneuert sich ab Fr., 18:40',
      'Woche 8 % erneuert sich ab Mi., 09:05',
      'Monat 4 % erneuert sich ab 29.01., 00:10',
    ])
    expect(component.emitted('open')).toHaveLength(1)
  })

  it('tells a used-up window from an unused one, in English', async () => {
    await setTestLocale('en')
    const { rows } = await openedText({
      limited: true,
      windows: [
        { key: '5h', percent: 100, exhausted: true, resetsAt: '2027-01-01T18:40:00' },
        { key: 'week', percent: 0, exhausted: false, resetsAt: null },
        { key: 'month', percent: 100, exhausted: true, resetsAt: null },
      ],
      blocked: true,
      blockedUntil: null,
    })
    expect(rows).toEqual([
      '5 hours 100% available again Fri 18:40',
      'Week 0% nothing used yet',
      'Month 100% Limit reached',
    ])
  })
})

describe('AssistantUsageNotice', () => {
  it.each([
    ['de', '2027-01-01T18:40:00', 'Limit erreicht – wieder verfügbar am Fr., 18:40'],
    ['en', '2027-01-01T18:40:00', 'Limit reached – available again Fri 18:40'],
    ['de', '2027-01-07T23:59:00', 'Limit erreicht – wieder verfügbar am Do., 23:59'],
    // Under 7 days away, but "Fr." is today.
    ['de', '2027-01-08T00:00:00', 'Limit erreicht – wieder verfügbar am 08.01., 00:00'],
    ['en', '2027-01-08T12:00:00', 'Limit reached – available again Jan 8, 12:00'],
    ['de', '2027-01-02T00:05:00', 'Limit erreicht – wieder verfügbar am Sa., 00:05'],
    ['de', null, 'Limit erreicht.'],
    ['en', null, 'Limit reached.'],
  ] as const)('%s, free again at %s: "%s"', async (locale, until, expected) => {
    await setTestLocale(locale)
    const component = await mountSuspended(UsageNotice, { props: { usage: blockedBudget(until) } })
    expect(plain(component.find('[role="status"]').text())).toBe(expected)
  })

  it('is empty while a turn is possible', async () => {
    const component = await mountSuspended(UsageNotice, { props: { usage: usageBudget() } })
    expect(component.find('[role="status"]').text()).toBe('')
  })
})

describe('useAssistantUsage', () => {
  async function mountUsage(answer: () => unknown) {
    const fetchMock = vi.fn(async (_url: string, _options?: unknown) => answer())
    vi.stubGlobal('$fetch', fetchMock)
    let api!: ReturnType<typeof useAssistantUsage>
    const component = await mountSuspended(defineComponent({
      setup() {
        api = useAssistantUsage()
        return () => null
      },
    }))
    await api.refresh()
    return { api, component, fetchMock }
  }

  it('unblocks by itself just after the reset time, with one request', async () => {
    let usage = blockedBudget('2027-01-01T12:10:00')
    const { api, fetchMock } = await mountUsage(() => usage)
    expect(api.isBlocked.value).toBe(true)

    usage = usageBudget()
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(api.isBlocked.value).toBe(false)

    await vi.advanceTimersByTimeAsync(30 * MINUTE)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('refreshes the shares when the oldest usage of a window drops out, at most every 30 seconds', async () => {
    const window = { key: '5h' as const, percent: 45, exhausted: false, resetsAt: '2027-01-01T12:10:00' }
    let usage = usageBudget({ windows: [window] })
    const { api, fetchMock } = await mountUsage(() => usage)

    usage = usageBudget({ windows: [{ ...window, percent: 20, resetsAt: '2027-01-01T12:10:02' }] })
    await vi.advanceTimersByTimeAsync(10 * MINUTE + 1000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(api.usage.value?.windows[0]?.percent).toBe(20)

    usage = usageBudget({ windows: [{ ...window, percent: 0, resetsAt: null }] })
    await vi.advanceTimersByTimeAsync(29_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.usage.value?.windows[0]?.percent).toBe(0)
    await vi.advanceTimersByTimeAsync(24 * HOUR)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('asks at most every 30 seconds when the server still blocks after the reset time, or doesn\'t answer', async () => {
    let answer = () => blockedBudget('2027-01-01T12:00:00') as unknown
    const { api, fetchMock } = await mountUsage(() => answer())
    // The reset time is due in a second: one early request, then the pause.
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    expect(fetchMock).toHaveBeenCalledTimes(12)

    answer = () => {
      throw new Error('offline')
    }
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(fetchMock).toHaveBeenCalledTimes(14)
    expect(api.isBlocked.value).toBe(true)

    answer = () => usageBudget()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(api.isBlocked.value).toBe(false)
  })

  it('asks once an hour while the reset time is far away, and never without one', async () => {
    let usage = blockedBudget('2027-01-20T12:00:00')
    const { fetchMock } = await mountUsage(() => usage)
    await vi.advanceTimersByTimeAsync(3 * HOUR)
    expect(fetchMock).toHaveBeenCalledTimes(4)

    usage = blockedBudget(null)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(fetchMock).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(24 * HOUR)
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it('asks when the tab becomes visible again, until it is unmounted', async () => {
    const { component, fetchMock } = await mountUsage(() => blockedBudget('2027-01-01T12:10:00'))
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(2)

    component.unmount()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('an older answer never replaces a newer one, nor a refused turn', async () => {
    const answers: Array<(usage: AssistantUsage) => void> = []
    const { api } = await mountUsage(() => usageBudget())
    vi.stubGlobal('$fetch', vi.fn(() => new Promise(resolve => answers.push(resolve))))

    void api.refresh()
    void api.refresh()
    answers[1]!(usageBudget({ blockedUntil: 'newer' }))
    await flushPromises()
    answers[0]!(usageBudget({ blockedUntil: 'older' }))
    await flushPromises()
    expect(api.usage.value?.blockedUntil).toBe('newer')

    void api.refresh()
    api.markBlocked('2027-01-01T18:40:00')
    answers[2]!(usageBudget())
    await flushPromises()
    expect(api.isBlocked.value).toBe(true)
  })
})
