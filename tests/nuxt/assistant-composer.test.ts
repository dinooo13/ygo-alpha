import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import type { DOMWrapper } from '@vue/test-utils'
import AssistantComposer from '~/components/assistant/Composer.vue'
import { ASSISTANT_MESSAGE_IMAGES_MAX } from '~~/shared/assistant-chat'
import { mountInApp } from './fixtures/app'
import { blockedBudget, usageBudget } from './fixtures/assistant-ui'

// Covers review finding #15's Composer gap: the image-count limit message, that
// `canSend` (and so the Send button) is false while an image is still being
// processed (#8), and Enter/Shift+Enter behaving as send/newline.

type Component = Awaited<ReturnType<typeof mountInApp>>

function findButton(component: Component, label: string) {
  return component.findAll('button').find((button: DOMWrapper<Element>) => button.attributes('aria-label') === label)
}

/** The composer itself: `mountInApp` wraps it, and its emits and exposed functions are its own. */
function composer(component: Component) {
  return component.findComponent(AssistantComposer)
}

function exposed(component: Component) {
  return composer(component).vm as unknown as { restoreDraft: (draft: unknown) => void }
}

function sendButton(component: Component) {
  return findButton(component, 'Senden')
}

/** happy-dom has no real canvas 2D support (`getContext('2d')` is `null`) —
 * stub it so `resizeImageToDataUrl` (Composer.vue) can run to completion. */
function stubCanvas() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D,
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,AAA')
}

function fakeBitmap() {
  return { width: 10, height: 10, close: vi.fn() }
}

function fileInputOf(component: Component) {
  return component.find('input[type="file"]')
}

async function selectFiles(component: Component, files: File[]) {
  const input = fileInputOf(component)
  Object.defineProperty(input.element, 'files', { value: files, configurable: true })
  await input.trigger('change')
}

function pngFile(name: string) {
  return new File(['x'], name, { type: 'image/png' })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('AssistantComposer', () => {
  it('rejects one image over the limit with a German error once the cap is already attached', async () => {
    stubCanvas()
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve(fakeBitmap())))

    const component = await mountInApp(AssistantComposer)

    const atCap = Array.from({ length: ASSISTANT_MESSAGE_IMAGES_MAX }, (_, i) => pngFile(`${i}.png`))
    await selectFiles(component, atCap)
    await flushPromises()
    expect(component.findAll('img').length).toBe(ASSISTANT_MESSAGE_IMAGES_MAX)
    expect(component.text()).not.toContain('höchstens')

    await selectFiles(component, [pngFile('one-too-many.png')])
    await flushPromises()

    expect(component.text()).toContain(`Es sind höchstens ${ASSISTANT_MESSAGE_IMAGES_MAX} Bilder pro Nachricht erlaubt.`)
    // Still only the cap's worth — the extra one was never added.
    expect(component.findAll('img').length).toBe(ASSISTANT_MESSAGE_IMAGES_MAX)
  })

  it('disables Senden while an image is still being processed, and re-enables it once done (#8)', async () => {
    stubCanvas()
    let resolveBitmap: (bitmap: unknown) => void = () => {}
    const bitmapPromise = new Promise((resolve) => { resolveBitmap = resolve })
    vi.stubGlobal('createImageBitmap', vi.fn(() => bitmapPromise))

    const component = await mountInApp(AssistantComposer)
    await component.find('textarea').setValue('Karte hinzufügen')
    expect(sendButton(component)!.attributes('disabled')).toBeUndefined()

    await selectFiles(component, [pngFile('a.png')])
    await flushPromises()

    // The image is still being resized (createImageBitmap hasn't resolved
    // yet) — sending now would silently drop it (images: []).
    expect(sendButton(component)!.attributes('disabled')).toBeDefined()

    resolveBitmap(fakeBitmap())
    await flushPromises()

    expect(sendButton(component)!.attributes('disabled')).toBeUndefined()
  })

  it('sends on Enter and inserts a newline on Shift+Enter', async () => {
    const component = await mountInApp(AssistantComposer)
    const textarea = component.find('textarea')
    await textarea.setValue('Hallo Assistent')

    await textarea.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(composer(component).emitted('send')).toBeUndefined()

    await textarea.trigger('keydown', { key: 'Enter' })
    expect(composer(component).emitted('send')).toEqual([[{ text: 'Hallo Assistent', files: [] }]])
  })

  it('sends a message of photos only with the button, as JPEG file parts', async () => {
    stubCanvas()
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve(fakeBitmap())))
    const component = await mountInApp(AssistantComposer)

    await selectFiles(component, [pngFile('a.png')])
    await flushPromises()
    await sendButton(component)!.trigger('click')

    expect(composer(component).emitted('send')).toEqual([[{ text: '', files: [{ mediaType: 'image/jpeg', url: 'data:image/jpeg;base64,AAA' }] }]])
    expect(component.findAll('img')).toHaveLength(0)
  })

  it('turns the button into "Abbrechen" while a turn runs, and keeps the field usable but unsendable', async () => {
    const component = await mountInApp(AssistantComposer, { props: { status: 'streaming' } })
    const textarea = component.find('textarea')
    expect(textarea.attributes('disabled')).toBeUndefined()

    await textarea.setValue('Nächste Frage')
    await textarea.trigger('keydown', { key: 'Enter' })
    expect(composer(component).emitted('send')).toBeUndefined()

    await findButton(component, 'Abbrechen')!.trigger('click')
    expect(composer(component).emitted('stop')).toHaveLength(1)
  })

  it('lets the next message be written, not sent, while the thread waits for a turn it doesn\'t stream (#203)', async () => {
    const component = await mountInApp(AssistantComposer, { props: { waiting: true } })
    const field = component.find('textarea')
    await field.setValue('Und dann?')
    await field.trigger('keydown', { key: 'Enter' })
    expect(field.element.disabled).toBe(false)
    expect(sendButton(component)!.attributes('disabled')).toBeDefined()
    expect(findButton(component, 'Abbrechen')).toBeFalsy()
    expect(composer(component).emitted('send')).toBeUndefined()
    await component.setProps({ waiting: false })
    expect(sendButton(component)!.attributes('disabled')).toBeUndefined()
    expect(field.element.value).toBe('Und dann?')
  })

  it('shows "Wird abgebrochen…" and disables the button while cancelling', async () => {
    const component = await mountInApp(AssistantComposer, { props: { status: 'ready', cancelling: true } })

    const cancelButton = findButton(component, 'Wird abgebrochen…')
    expect(cancelButton).toBeTruthy()
    expect(cancelButton!.attributes('disabled')).toBeDefined()
  })

  it('stays "Senden" after an error; the retry is in the thread (#203)', async () => {
    const component = await mountInApp(AssistantComposer, { props: { status: 'error' } })
    expect(findButton(component, 'Erneut versuchen')).toBeUndefined()
    expect(sendButton(component)!.attributes('disabled')).toBeDefined()

    await component.find('textarea').setValue('Neue Nachricht')
    await sendButton(component)!.trigger('click')
    expect(composer(component).emitted('send')).toEqual([[{ text: 'Neue Nachricht', files: [] }]])
  })

  it('locks the field, the photo button and Senden while the budget is used up, and keeps the draft (#203)', async () => {
    stubCanvas()
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve(fakeBitmap())))
    const component = await mountInApp(AssistantComposer, { props: { usage: usageBudget() } })
    const field = () => component.find('textarea').element as HTMLTextAreaElement
    const photoButton = () => component.find('button[aria-label="Foto hinzufügen"]')
    await component.find('textarea').setValue('Angefangene Frage')
    await selectFiles(component, [pngFile('a.png')])
    await flushPromises()

    await component.setProps({ usage: blockedBudget() })
    expect(field().disabled).toBe(true)
    expect(photoButton().attributes('disabled')).toBeDefined()
    expect(sendButton(component)!.attributes('disabled')).toBeDefined()
    expect(component.find('[role="status"]').text()).toMatch(/^Limit erreicht – wieder verfügbar am /)

    await component.setProps({ usage: usageBudget() })
    expect(field().disabled).toBe(false)
    expect(field().value).toBe('Angefangene Frage')
    expect(component.findAll('img')).toHaveLength(1)
    expect(component.find('[role="status"]').text()).toBe('')
    expect(sendButton(component)!.attributes('disabled')).toBeUndefined()
  })

  it('keeps the draft and locks everything while the start page creates the conversation (#203)', async () => {
    stubCanvas()
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve(fakeBitmap())))
    const component = await mountInApp(AssistantComposer, { props: { keepDraft: true } })
    const field = component.find('textarea')
    await field.setValue('Erste Frage')
    await selectFiles(component, [pngFile('a.png')])
    await flushPromises()
    await field.trigger('keydown', { key: 'Enter' })
    expect(composer(component).emitted('send')).toHaveLength(1)

    await component.setProps({ keepDraft: true, starting: true })
    await field.trigger('keydown', { key: 'Enter' })
    expect(composer(component).emitted('send')).toHaveLength(1)
    expect((field.element as HTMLTextAreaElement).disabled).toBe(true)
    expect(findButton(component, 'Wird gesendet…')!.attributes('disabled')).toBeDefined()
    expect(findButton(component, 'Bild 1 entfernen')!.attributes('disabled')).toBeDefined()

    await component.setProps({ keepDraft: true, starting: false, error: 'Hat nicht geklappt.' })
    expect((field.element as HTMLTextAreaElement).value).toBe('Erste Frage')
    expect(component.findAll('img')).toHaveLength(1)
    expect(component.find('[role="alert"]').text()).toBe('Hat nicht geklappt.')
    expect(sendButton(component)!.attributes('disabled')).toBeUndefined()
  })

  it('removes a photo with its own button', async () => {
    stubCanvas()
    vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve(fakeBitmap())))
    const component = await mountInApp(AssistantComposer)
    await selectFiles(component, [pngFile('a.png'), pngFile('b.png')])
    await flushPromises()
    await findButton(component, 'Bild 2 entfernen')!.trigger('click')
    expect(component.findAll('img').map(image => image.attributes('alt'))).toEqual(['Foto 1'])
  })

  it('names its keys in a hint the field points to', async () => {
    const component = await mountInApp(AssistantComposer)
    const hint = component.find(`[id="${component.find('textarea').attributes('aria-describedby')}"]`)
    expect(hint.text()).toBe('Enter sendet, Umschalt+Enter macht eine neue Zeile')
  })

  it('puts a message that wasn\'t sent before what was written since', async () => {
    const component = await mountInApp(AssistantComposer)
    await component.find('textarea').setValue('Danach')
    exposed(component).restoreDraft({ text: 'Zuerst', files: [{ mediaType: 'image/jpeg', url: 'data:image/jpeg;base64,AAA' }] })
    await flushPromises()
    expect((component.find('textarea').element as HTMLTextAreaElement).value).toBe('Zuerst\n\nDanach')
    expect(component.findAll('img')).toHaveLength(1)
  })

  it('offers no dictation even when the browser supports Web Speech', async () => {
    vi.stubGlobal('SpeechRecognition', vi.fn())
    vi.stubGlobal('webkitSpeechRecognition', vi.fn())

    const component = await mountInApp(AssistantComposer)

    expect(component.find('button[aria-label="Aufnahme starten"]').exists()).toBe(false)
    expect(component.text()).not.toContain('Sprache:')
    expect(findButton(component, 'Deutsch')).toBeUndefined()
  })
})
