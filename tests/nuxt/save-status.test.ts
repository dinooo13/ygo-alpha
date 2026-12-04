import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import SaveStatus from '~/components/layout/SaveStatus.vue'
import { setTestLocale } from './fixtures/locale'

// The quiet "Speichert…" / "Gespeichert" of editors that save at once (#197).

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(async () => {
  vi.useRealTimers()
  await setTestLocale('de')
})
enableAutoUnmount(afterEach)

async function mountStatus(props: { pending: number | boolean, error?: boolean } = { pending: 0 }) {
  const component = await mountSuspended(SaveStatus, { props })
  const status = () => component.find('[data-testid="save-status"]')
  return { component, status }
}

describe('LayoutSaveStatus', () => {
  it('shows nothing on mount', async () => {
    const { status } = await mountStatus({ pending: 0 })
    expect(status().exists()).toBe(false)
  })

  it('says "Speichert…" when mounted with writes already queued', async () => {
    const { component, status } = await mountStatus({ pending: 2 })
    expect(status().text()).toBe('Speichert…')

    await component.setProps({ pending: 0 })
    expect(status().text()).toBe('Gespeichert')
  })

  it('hides "Speichert…" as soon as the write fails, before its queue settles', async () => {
    const { component, status } = await mountStatus()
    await component.setProps({ pending: 1 })
    expect(status().text()).toBe('Speichert…')

    await component.setProps({ error: true })
    expect(status().exists()).toBe(false)

    await component.setProps({ pending: 0 })
    expect(status().exists()).toBe(false)
  })

  it('shows nothing when mounted with a failed write still queued', async () => {
    const { status } = await mountStatus({ pending: 1, error: true })
    expect(status().exists()).toBe(false)
  })

  it('says "Speichert…" again when a retry clears the error while the queue is busy', async () => {
    const { component, status } = await mountStatus()
    await component.setProps({ pending: 1 })
    await component.setProps({ error: true })
    expect(status().exists()).toBe(false)

    await component.setProps({ pending: 2, error: false })
    expect(status().text()).toBe('Speichert…')

    await component.setProps({ pending: 0 })
    expect(status().text()).toBe('Gespeichert')
  })

  it('says "Speichert…" while writes are queued, then "Gespeichert" for 2 s, then nothing', async () => {
    const { component, status } = await mountStatus()

    await component.setProps({ pending: 2 })
    expect(status().text()).toBe('Speichert…')
    expect(status().attributes('data-state')).toBe('saving')

    await component.setProps({ pending: 1 })
    expect(status().text()).toBe('Speichert…')

    await component.setProps({ pending: 0 })
    expect(status().text()).toBe('Gespeichert')
    expect(status().attributes('data-state')).toBe('saved')

    vi.advanceTimersByTime(1999)
    await nextTick()
    expect(status().exists()).toBe(true)
    vi.advanceTimersByTime(1)
    await nextTick()
    expect(status().exists()).toBe(false)
  })

  it('starts the 2 s over after a new write', async () => {
    const { component, status } = await mountStatus()
    await component.setProps({ pending: 1 })
    await component.setProps({ pending: 0 })

    vi.advanceTimersByTime(1500)
    await component.setProps({ pending: 1 })
    expect(status().text()).toBe('Speichert…')
    await component.setProps({ pending: 0 })

    vi.advanceTimersByTime(1500)
    await nextTick()
    expect(status().text()).toBe('Gespeichert')
    vi.advanceTimersByTime(500)
    await nextTick()
    expect(status().exists()).toBe(false)
  })

  it('shows nothing when the last write failed', async () => {
    const { component, status } = await mountStatus()
    await component.setProps({ pending: 1 })
    await component.setProps({ pending: 0, error: true })

    expect(status().exists()).toBe(false)

    // Clearing the error with nothing queued is no "Gespeichert" either.
    await component.setProps({ error: false })
    expect(status().exists()).toBe(false)
  })

  it('hides "Gespeichert" at once when an error comes in later', async () => {
    const { component, status } = await mountStatus()
    await component.setProps({ pending: 1 })
    await component.setProps({ pending: 0 })
    expect(status().text()).toBe('Gespeichert')

    await component.setProps({ error: true })
    expect(status().exists()).toBe(false)
  })

  it('takes a boolean too', async () => {
    const { component, status } = await mountStatus({ pending: false })
    await component.setProps({ pending: true })
    expect(status().text()).toBe('Speichert…')
    await component.setProps({ pending: false })
    expect(status().text()).toBe('Gespeichert')
  })

  it('speaks English', async () => {
    await setTestLocale('en')
    const { component, status } = await mountStatus()
    await component.setProps({ pending: 1 })
    expect(status().text()).toBe('Saving…')
    await component.setProps({ pending: 0 })
    expect(status().text()).toBe('Saved')
  })

  it('stays out of the accessibility tree: the editors announce changes themselves', async () => {
    const { component, status } = await mountStatus()
    await component.setProps({ pending: 1 })

    expect(status().attributes('aria-hidden')).toBe('true')
    expect(component.find('[aria-live]').exists()).toBe(false)
    expect(component.find('[role="status"]').exists()).toBe(false)
  })
})
