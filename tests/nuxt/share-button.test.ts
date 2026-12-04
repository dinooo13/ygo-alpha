import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import ShareButton from '~/components/sharing/ShareButton.vue'
import type { Visibility } from '~~/shared/sharing'
import { setTestLocale } from './fixtures/locale'

function mountButton(visibility: Visibility | null, attrs: Record<string, unknown> = {}) {
  return mountSuspended(ShareButton, { props: { label: 'Teilen', visibility }, attrs })
}

function stateIcon(component: Awaited<ReturnType<typeof mountButton>>) {
  return component.findAllComponents({ name: 'UIcon' })
    .find(icon => icon.attributes('data-testid') === 'share-visibility-icon')
}

afterEach(async () => {
  await setTestLocale('de')
})

describe('sharing share button (#198)', () => {
  it.each([
    ['private', 'Teilen · Privat', 'i-lucide-lock'],
    ['link', 'Teilen · Nur über Link', 'i-lucide-link'],
    ['public', 'Teilen · Öffentlich', 'i-lucide-globe'],
  ] as const)('names the %s state and shows its icon', async (visibility, name, icon) => {
    const component = await mountButton(visibility)

    expect(component.text()).toBe(name)
    expect(component.find('button').attributes('title')).toBe(name)
    expect(stateIcon(component)?.props('name')).toBe(icon)
  })

  it('keeps the state words for screen readers below xl, where the icon stands in', async () => {
    const component = await mountButton('public')

    const suffix = component.findAll('span').find(span => span.text() === '· Öffentlich')
    expect(suffix?.classes()).toEqual(expect.arrayContaining(['text-muted', 'max-xl:sr-only']))
    expect(stateIcon(component)?.classes()).toContain('xl:hidden')
    expect(stateIcon(component)?.attributes('aria-hidden')).toBe('true')
  })

  it('reads in English', async () => {
    await setTestLocale('en')
    const component = await mountSuspended(ShareButton, { props: { label: 'Share', visibility: 'link' } })

    expect(component.text()).toBe('Share · Link only')
  })

  it('reads plain "Teilen" without a known state', async () => {
    const component = await mountButton(null)

    expect(component.text()).toBe('Teilen')
    expect(stateIcon(component)).toBeUndefined()
    expect(component.find('button').attributes('data-visibility')).toBeUndefined()
  })

  it('passes disabled and click through, with a 44px target below lg', async () => {
    const onClick = vi.fn()
    const component = await mountButton('private', { onClick })
    const button = component.find('button')

    expect(button.classes()).toContain('tap-target')
    await button.trigger('click')
    expect(onClick).toHaveBeenCalledTimes(1)

    const disabled = await mountButton('private', { disabled: true })
    expect(disabled.find('button').attributes('disabled')).toBeDefined()
  })
})
