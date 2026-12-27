// The conversation list (#203): rows by local calendar day with a relative
// time, the open one marked, delete in the ⋯ menu.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import ConversationList from '~/components/assistant/ConversationList.vue'
import { formatRelativeTime, groupConversationsByAge } from '~/utils/conversation-age'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'

// A Friday at 01:30, local time.
const NOW = new Date(2027, 0, 1, 1, 30)

function at(...date: [number, number, number, number, number]): string {
  return new Date(...date).toISOString()
}

function item(id: string, updatedAt: string) {
  return { id, title: `Titel ${id}`, updatedAt }
}

const ITEMS = [
  item('today', at(2027, 0, 1, 0, 10)),
  // 100 minutes ago, but on the day before.
  item('yesterday', at(2026, 11, 31, 23, 50)),
  item('week', at(2026, 11, 25, 0, 0)),
  item('older', at(2026, 11, 24, 23, 59)),
  item('old', at(2026, 5, 3, 12, 0)),
]

describe('groupConversationsByAge', () => {
  it('groups by calendar day, not by hours', () => {
    expect(groupConversationsByAge(ITEMS, NOW.getTime()).map(group => [group.age, group.items.map(entry => entry.id)])).toEqual([
      ['today', ['today']],
      ['yesterday', ['yesterday']],
      ['lastWeek', ['week']],
      ['older', ['older', 'old']],
    ])
  })

  it('leaves out empty groups, and counts a time ahead of this clock as today', () => {
    expect(groupConversationsByAge([item('ahead', at(2027, 0, 2, 9, 0))], NOW.getTime()).map(group => group.age)).toEqual(['today'])
    expect(groupConversationsByAge([], NOW.getTime())).toEqual([])
  })
})

describe('formatRelativeTime', () => {
  const MINUTE = 60_000
  const DAY = 24 * 60 * MINUTE

  it.each([
    [-5 * MINUTE, 'jetzt', 'now'],
    [59_000, 'jetzt', 'now'],
    [5 * MINUTE, 'vor 5 Min.', '5 min. ago'],
    [59.9 * MINUTE, 'vor 59 Min.', '59 min. ago'],
    [150 * MINUTE, 'vor 2 Std.', '2 hr. ago'],
    [DAY, 'vor 1 Tag', '1 day ago'],
    [6.9 * DAY, 'vor 6 Tagen', '6 days ago'],
    [13 * DAY, 'vor 1 Woche', '1 wk. ago'],
    [41 * DAY, 'vor 5 Wochen', '5 wk. ago'],
    [42 * DAY, null, null],
  ])('%i ms ago: %s / %s', (elapsed, de, en) => {
    const iso = new Date(NOW.getTime() - elapsed).toISOString()
    expect(formatRelativeTime(iso, NOW.getTime(), 'de')).toBe(de)
    expect(formatRelativeTime(iso, NOW.getTime(), 'en')).toBe(en)
  })
})

describe('AssistantConversationList', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(NOW)
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    await setTestLocale('de')
    document.body.innerHTML = ''
  })

  enableAutoUnmount(afterEach)

  async function mountList(props: Record<string, unknown> = {}) {
    const component = await mountInApp(ConversationList, { props: { items: ITEMS, activeId: 'yesterday', ...props }, attachTo: document.body })
    await flushPromises()
    return component
  }

  it('shows headings, titles and times, and marks the open conversation', async () => {
    const component = await mountList()
    expect(component.findAll('h2').map(heading => heading.text())).toEqual(['Heute', 'Gestern', 'Letzte 7 Tage', 'Älter'])
    expect(component.findAll('time').map(time => time.text())).toEqual(['vor 1 Std.', 'vor 1 Std.', 'vor 1 Woche', 'vor 1 Woche', '03.06.2026'])
    expect(component.findAll('li a[aria-current="page"]').map(link => link.text())).toEqual(['Titel yesterday'])
    expect(component.find('a[href="/assistant?new=1"]').attributes('aria-current')).toBeUndefined()
  })

  it('follows the clock while it is open, in English', async () => {
    await setTestLocale('en')
    const component = await mountList({ items: [item('a', at(2027, 0, 1, 1, 29))] })
    expect(component.find('time').text()).toBe('1 min. ago')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(component.find('time').text()).toBe('2 min. ago')

    vi.setSystemTime(new Date(2027, 0, 2, 8, 0))
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(component.find('h2').text()).toBe('Yesterday')
  })

  it('deletes from the menu after a confirmation', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(null))
    vi.stubGlobal('$fetch', fetchMock)
    const component = await mountList()
    const confirmRequest = useConfirmDialogState()

    async function chooseDelete() {
      await component.find('button[aria-label="Optionen für „Titel today“"]').trigger('click')
      await flushPromises()
      const entry = document.querySelector<HTMLElement>('[role="menuitem"]')!
      expect(entry.textContent).toContain('Löschen')
      entry.click()
      await flushPromises()
    }

    await chooseDelete()
    expect(confirmRequest.value?.description).toContain('Titel today')
    confirmRequest.value!.resolve(false)
    await flushPromises()
    expect(fetchMock).not.toHaveBeenCalled()

    await chooseDelete()
    confirmRequest.value!.resolve(true)
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledWith('/api/assistant/chat/today', { method: 'DELETE' })
    expect(component.findComponent(ConversationList).emitted('deleted')).toEqual([['today']])
    confirmRequest.value = null
  })
})
