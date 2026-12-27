import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CardStatusPicker from '~/components/formats/CardStatusPicker.vue'
import type { EntryCandidate, EntrySuggestResult } from '~/utils/card-entry'
import { cardListLines, chunkCardListLines, sortCardListMatches } from '~/utils/format-card-list'
import { MAX_FILTER_ENTRIES } from '~~/shared/rule-formats'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'

const toast = vi.hoisted(() => ({ add: vi.fn() }))
mockNuxtImport('useToast', () => () => toast)

afterEach(async () => {
  vi.unstubAllGlobals()
  toast.add.mockReset()
  await setTestLocale('de')
})
enableAutoUnmount(afterEach)

function candidate(cardId: number, overrides: Partial<EntryCandidate> = {}): EntryCandidate {
  return {
    cardId,
    name: `Card ${cardId}`,
    nameDe: `Karte ${cardId}`,
    type: 'Spell Card',
    frameType: 'spell',
    imageSmall: null,
    score: 1,
    matchedBy: 'exact',
    ...overrides,
  }
}

function result(raw: string, ...candidates: EntryCandidate[]): EntrySuggestResult {
  const setCode = /[A-Z]{3}-\d{3}/.exec(raw)?.[0]
  const query = raw.replace(/ \(.*\)$/, '')
  return { input: { raw, quantity: 1, query, ...(setCode ? { setCode } : {}) }, candidates }
}

describe('cardListLines', () => {
  it('keeps each card line once and drops what names no card', () => {
    expect(cardListLines('Pot of Greed\r\n\n  pot of greed \n#main\nMonster\n3\n3x\n , \n3x Raigeki\n7 Colored Fish\n46986414'))
      .toEqual(['Pot of Greed', '3x Raigeki', '7 Colored Fish', '46986414'])
  })

  it('splits a long list into batches of 50', () => {
    const lines = Array.from({ length: 120 }, (_, index) => `Card ${index}`)
    const chunks = chunkCardListLines(lines)
    expect(chunks.map(chunk => chunk.length)).toEqual([50, 50, 20])
    expect(chunks.flat()).toEqual(lines)
  })
})

describe('sortCardListMatches', () => {
  it('takes certain cards once and skips those the rule already has', () => {
    const matches = sortCardListMatches([
      result('Card 1', candidate(1)),
      result('SDY-002', candidate(2, { matchedBy: 'set_code' })),
      result('00000001', candidate(1, { matchedBy: 'passcode' })),
      result('Card 9', candidate(9)),
    ], [9])

    expect(matches.cards.map(card => card.cardId)).toEqual([1, 2])
    expect(matches.skipped).toBe(2)
    expect(matches.open).toEqual([])
  })

  it('leaves a similar name open, preselected like in quick entry', () => {
    const { cards, open } = sortCardListMatches([
      result('Card 11', candidate(1, { score: 0.92, matchedBy: 'fuzzy' })),
      result('Crd', candidate(2, { score: 0.5, matchedBy: 'fuzzy' })),
      result('Nonsense'),
    ], [])

    expect(cards).toEqual([])
    expect(open.map(row => [row.raw, row.selectedCardId])).toEqual([['Card 11', 1], ['Crd', null], ['Nonsense', null]])
  })

  it('asks when a line names two cards', () => {
    const { cards, open } = sortCardListMatches([
      result('Card 2 (SDY-001)', candidate(1, { matchedBy: 'set_code' }), candidate(2)),
      result('SDY-003', candidate(3, { matchedBy: 'set_code' }), candidate(4, { matchedBy: 'set_code' })),
    ], [])

    expect(cards).toEqual([])
    expect(open.map(row => row.selectedCardId)).toEqual([null, null])
  })

  it('trusts a set code beside a name only when that card has the name', () => {
    const line = (query: string) => ({
      input: { raw: `${query} (LOB-001)`, quantity: 1, query, setCode: 'LOB-001' },
      candidates: [candidate(1, { matchedBy: 'set_code' }), candidate(2, { score: 0.86, matchedBy: 'fuzzy' })],
    })

    expect(sortCardListMatches([line('Crd 2')], [])).toMatchObject({
      cards: [], open: [{ raw: 'Crd 2 (LOB-001)', selectedCardId: null }],
    })
    for (const query of ['card 1', 'Karte 1', 'LOB-001']) {
      expect(sortCardListMatches([line(query)], []).cards.map(card => card.cardId), query).toEqual([1])
    }
  })

  it('shows an open line once when two batches return it', () => {
    expect(sortCardListMatches([result('Nonsense'), result('nonsense')], []).open).toHaveLength(1)
  })
})

describe('"Liste einfügen" in a card rule', () => {
  function suggest(answer: (line: string) => EntryCandidate[]) {
    const mock = vi.fn(async (url: string, options?: { body: { items: string[] }, signal?: AbortSignal }) =>
      url === '/api/inventory/entry/suggest'
        ? { results: options!.body.items.map(line => result(line, ...answer(line))) }
        : null)
    vi.stubGlobal('$fetch', mock)
    return { batches: () => mock.mock.calls.filter(([url]) => url === '/api/inventory/entry/suggest').map(([, options]) => options!.body.items.length) }
  }

  const exactByNumber = (line: string) => {
    const id = /^Card (\d+)$/.exec(line)?.[1]
    return id ? [candidate(Number(id))] : []
  }

  async function mountPicker(props: Record<string, unknown> = {}) {
    const component = await mountInApp(CardStatusPicker, {
      props: { modelValue: [], cardNames: {}, statusLabel: 'Verboten', ...props },
    })
    const picker = component.findComponent(CardStatusPicker)
    return {
      component,
      picker,
      added: () => (picker.emitted('update:modelValue') as Array<[number[]]> | undefined)?.map(([ids]) => ids) ?? [],
    }
  }

  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')

  function dialogButton(label: string) {
    return [...dialog()!.querySelectorAll('button')].find(button => (button.getAttribute('aria-label') ?? button.textContent)!.trim() === label)!
  }

  async function paste(component: Awaited<ReturnType<typeof mountPicker>>['component'], text: string, open = 'Liste einfügen', submit = 'Karten hinzufügen') {
    await component.findAll('button').find(button => button.text() === open)!.trigger('click')
    await flushPromises()
    const textarea = dialog()!.querySelector('textarea')!
    textarea.value = text
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    dialogButton(submit).click()
    await flushPromises()
  }

  it('puts a list of 120 names into the rule in one go, in batches of 50', async () => {
    const { batches } = suggest(exactByNumber)
    const { component, picker, added } = await mountPicker({ modelValue: [7] })

    await paste(component, Array.from({ length: 120 }, (_, index) => `Card ${index + 1}`).join('\n'))

    expect(batches()).toEqual([50, 50, 20])
    expect(added()).toHaveLength(1)
    expect(added()[0]).toHaveLength(120)
    expect(new Set(added()[0]).size).toBe(120)
    expect((picker.emitted('resolved') as Array<[unknown[]]>)[0]![0]).toHaveLength(119)
    expect(picker.emitted('update:modelValue')).toHaveLength(1)
    expect(toast.add).toHaveBeenCalledWith(expect.objectContaining({
      title: '119 Karten hinzugefügt',
      description: '1 Karte war schon in der Regel oder doppelt',
    }))
    expect(dialog()).toBeNull()
  })

  it('adds the certain cards at once and keeps the other lines until they are picked or skipped', async () => {
    suggest(line => line === 'Crd 2' ? [candidate(2, { score: 0.9, matchedBy: 'fuzzy' })] : exactByNumber(line))
    const { component, added } = await mountPicker()

    await paste(component, 'Card 1\nCrd 2\nNonsense')

    expect(added()).toEqual([[1]])
    await component.setProps({ modelValue: [1] })
    expect(dialog()!.textContent).toContain('1 Karte hinzugefügt')
    expect(dialog()!.textContent).toContain('2 Zeilen offen')
    expect(dialog()!.textContent).toContain('Nonsense')
    expect(dialog()!.textContent).toContain('Kein Treffer')
    expect(dialog()!.textContent).toContain('1 Zeile hat noch keine Karte')
    // The preselected similar name is not called certain.
    expect(dialog()!.textContent).not.toContain('Sicher')
    // A rule has no copies, so the rows have no stepper.
    expect(dialog()!.querySelector('[role="spinbutton"]')).toBeNull()

    dialogButton('Nonsense entfernen').click()
    await flushPromises()
    expect(dialog()!.textContent).toContain('1 Zeile offen')

    dialogButton('Auswahl hinzufügen').click()
    await flushPromises()
    expect(added().at(-1)).toEqual([1, 2])
    expect(toast.add).toHaveBeenCalledWith(expect.objectContaining({ title: '2 Karten hinzugefügt' }))
    expect(dialog()).toBeNull()
  })

  it('adds nothing when a batch fails, and keeps the text', async () => {
    let calls = 0
    vi.stubGlobal('$fetch', vi.fn(async (url: string, options?: { body: { items: string[] } }) => {
      if (url !== '/api/inventory/entry/suggest') return null
      calls += 1
      if (calls === 2) throw new Error('offline')
      return { results: options!.body.items.map(line => result(line, ...exactByNumber(line))) }
    }))
    const { component, added } = await mountPicker()

    await paste(component, Array.from({ length: 60 }, (_, index) => `Card ${index + 1}`).join('\n'))

    expect(added()).toEqual([])
    expect(dialog()!.querySelector('[role="alert"]')!.textContent).toContain('Es wurde nichts hinzugefügt.')
    expect(dialog()!.querySelector('textarea')!.value).toContain('Card 60')
  })

  it('adds nothing beyond what a rule holds', async () => {
    suggest(exactByNumber)
    const { component, added } = await mountPicker({ modelValue: Array.from({ length: MAX_FILTER_ENTRIES }, (_, index) => index + 1000) })

    await paste(component, 'Card 1')

    expect(added()).toEqual([])
    expect(dialog()!.querySelector('[role="alert"]')!.textContent).toContain('höchstens 200 Karten')
  })

  it('drops the lookup when the dialog is closed while it runs', async () => {
    let finish = () => {}
    vi.stubGlobal('$fetch', vi.fn((url: string) => url === '/api/inventory/entry/suggest'
      ? new Promise((resolve) => { finish = () => resolve({ results: [result('Card 1', candidate(1))] }) })
      : Promise.resolve(null)))
    const { component, added } = await mountPicker()

    await paste(component, 'Card 1')
    dialogButton('Abbrechen').click()
    await flushPromises()
    finish()
    await flushPromises()

    expect(added()).toEqual([])
    expect(toast.add).not.toHaveBeenCalled()
  })

  it('speaks English', async () => {
    await setTestLocale('en')
    suggest(() => [])
    const { component } = await mountPicker({ statusLabel: 'Forbidden' })

    await paste(component, 'Nonsense', 'Paste list', 'Add cards')

    expect(dialog()!.textContent).toContain('Paste a card list: Forbidden')
    expect(dialog()!.textContent).toContain('0 cards added')
    expect(dialog()!.textContent).toContain('1 open line')
  })

  it('is not offered in a read-only format', async () => {
    const { component } = await mountPicker({ disabled: true })
    expect(component.text()).not.toContain('Liste einfügen')
  })
})
