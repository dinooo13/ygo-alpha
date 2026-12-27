import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { UButton, UTooltip } from '#components'
import RemoveButton from '~/components/layout/RemoveButton.vue'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'

// The one button that removes something from a list (#199).

enableAutoUnmount(afterEach)

afterEach(async () => {
  await setTestLocale('de')
})

describe('LayoutRemoveButton', () => {
  it('is a red ghost trash icon with a specific aria-label and a tooltip', async () => {
    const component = await mountInApp(RemoveButton, { props: { label: 'Kuriboh von der Wunschliste entfernen' } })

    const button = component.find('button')
    expect(button.attributes('aria-label')).toBe('Kuriboh von der Wunschliste entfernen')
    expect(button.text()).toBe('')
    expect(button.classes()).toContain('tap-target')
    expect(component.findComponent(UButton).props()).toMatchObject({
      icon: 'i-lucide-trash-2',
      color: 'error',
      variant: 'ghost',
      size: 'xs',
    })
    expect(component.findComponent(UTooltip).props('text')).toBe('Entfernen')

    await setTestLocale('en')
    expect(component.findComponent(UTooltip).props('text')).toBe('Remove')
  })

  it('takes the row\'s size and another tooltip', async () => {
    const component = await mountInApp(RemoveButton, { props: { label: 'Unterhaltung löschen', size: 'sm', tooltip: 'Löschen' } })

    expect(component.findComponent(UButton).props('size')).toBe('sm')
    expect(component.findComponent(UTooltip).props('text')).toBe('Löschen')
  })

  it('passes a class, listeners and the button\'s other props on', async () => {
    const onClick = vi.fn()
    const component = await mountInApp(RemoveButton, { props: { label: 'Entfernen', class: 'relative z-10', onClick } })

    const button = component.find('button')
    expect(button.classes()).toEqual(expect.arrayContaining(['tap-target', 'relative', 'z-10']))
    await button.trigger('click')
    expect(onClick).toHaveBeenCalledOnce()

    await component.setProps({ loading: true })
    expect(button.attributes('disabled')).toBeDefined()
  })
})
