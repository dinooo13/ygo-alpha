// "Cardmarket-Wants kopieren" (#241): the wishlist as text for Cardmarket's
// wants lists, on the clipboard.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import CopyWantsButton from '~/components/wishlist/CopyWantsButton.vue'
import type { WishlistWant } from '~~/shared/sharing'
import { setTestLocale } from './fixtures/locale'

const toastAdd = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))

enableAutoUnmount(afterEach)

const WANTS: WishlistWant[] = [{ quantity: 3, name: 'Dark Magician' }, { quantity: 1, name: 'Kuriboh' }]
const TEXT = '3 Dark Magician\n1 Kuriboh'

let writeText: ReturnType<typeof vi.fn>

beforeEach(() => {
  writeText = vi.fn(() => Promise.resolve())
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  vi.stubGlobal('ClipboardItem', undefined)
})

afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  toastAdd.mockClear()
  await setTestLocale('de')
})

function stubWants(answer: () => Promise<unknown> = () => Promise.resolve({ items: WANTS })) {
  const fetchMock = vi.fn(answer)
  vi.stubGlobal('$fetch', fetchMock)
  return fetchMock
}

const mountButton = (props: { q?: string, settled?: () => Promise<void> } = {}) =>
  mountSuspended(CopyWantsButton, { props: { q: '', settled: () => Promise.resolve(), ...props } })

describe('WishlistCopyWantsButton', () => {
  it('copies the whole wishlist, says "Kopiert!" for a moment and shows a toast', async () => {
    const fetchMock = stubWants()
    const component = await mountButton()
    expect(component.text()).toBe('Cardmarket-Wants kopieren')

    vi.useFakeTimers()
    await component.trigger('click')
    await flushPromises()

    expect(fetchMock.mock.calls).toEqual([['/api/wishlist/wants', { query: { q: undefined } }]])
    expect(writeText).toHaveBeenCalledWith(TEXT)
    expect(component.text()).toBe('Kopiert!')
    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({
      title: '2 Karten für Cardmarket kopiert',
      description: 'Füge den Text bei Cardmarket in eine Wants-Liste ein.',
      color: 'success',
    }))

    vi.advanceTimersByTime(2000)
    await flushPromises()
    expect(component.text()).toBe('Cardmarket-Wants kopieren')
  })

  it('asks only for what the search finds', async () => {
    const fetchMock = stubWants()
    const component = await mountButton({ q: 'magier' })
    await component.trigger('click')
    await flushPromises()
    expect(fetchMock.mock.calls).toEqual([['/api/wishlist/wants', { query: { q: 'magier' } }]])
  })

  it('waits for a quantity still being saved', async () => {
    const fetchMock = stubWants()
    let settle = () => {}
    const component = await mountButton({ settled: () => new Promise((resolve) => { settle = resolve }) })
    await component.trigger('click')
    await flushPromises()
    expect(fetchMock).not.toHaveBeenCalled()

    settle()
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(TEXT)
  })

  it('hands the browser the text as a promise within the click, which Safari needs', async () => {
    let answer: (value: unknown) => void = () => {}
    stubWants(() => new Promise((resolve) => { answer = resolve }))
    const written: Array<Record<string, Promise<Blob>>> = []
    vi.stubGlobal('ClipboardItem', function (data: Record<string, Promise<Blob>>) {
      written.push(data)
    })
    const write = vi.fn(async () => {
      await written[0]!['text/plain']
    })
    Object.defineProperty(navigator, 'clipboard', { value: { write, writeText }, configurable: true })

    const component = await mountButton()
    await component.trigger('click')
    // Before the server answered.
    expect(write).toHaveBeenCalledTimes(1)

    answer({ items: WANTS })
    await flushPromises()
    expect(await (await written[0]!['text/plain'])!.text()).toBe(TEXT)
    expect(writeText).not.toHaveBeenCalled()
    expect(component.text()).toBe('Kopiert!')
  })

  it('warns when the text is longer than one wants list on Cardmarket', async () => {
    stubWants(() => Promise.resolve({ items: Array.from({ length: 151 }, (_, i) => ({ quantity: 1, name: `Card ${i}` })) }))
    const component = await mountButton()
    await component.trigger('click')
    await flushPromises()
    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({
      title: '151 Karten für Cardmarket kopiert',
      description: 'Eine Wants-Liste bei Cardmarket fasst höchstens 150 Einträge. Verteile den Text auf mehrere Listen.',
      color: 'warning',
    }))
  })

  it.each([
    ['the wishlist cannot be read', () => stubWants(() => Promise.reject(new Error('offline'))), 'Die Wunschliste konnte nicht geladen werden.'],
    ['neither the wishlist can be read nor a clipboard exists', () => {
      stubWants(() => Promise.reject(new Error('offline')))
      Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    }, 'Die Wunschliste konnte nicht geladen werden.'],
    ['the clipboard refuses', () => {
      stubWants()
      writeText.mockRejectedValue(new Error('denied'))
    }, 'Das Kopieren in die Zwischenablage hat nicht geklappt.'],
    ['the list was emptied elsewhere', () => stubWants(() => Promise.resolve({ items: [] })), 'Hier gibt es nichts zu kopieren.'],
  ])('says so and claims no copy when %s', async (_, arrange, title) => {
    arrange()
    const component = await mountButton()
    await component.trigger('click')
    await flushPromises()
    expect(toastAdd.mock.calls.map(([toast]) => toast.title)).toEqual([title])
    expect(component.text()).toBe('Cardmarket-Wants kopieren')
  })

  it('reads in English', async () => {
    await setTestLocale('en')
    stubWants()
    const component = await mountButton()
    expect(component.text()).toBe('Copy Cardmarket Wants')
    await component.trigger('click')
    await flushPromises()
    expect(component.text()).toBe('Copied!')
    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({ title: 'Copied 2 cards for Cardmarket' }))
  })
})
