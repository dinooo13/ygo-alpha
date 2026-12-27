import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { UIcon } from '#components'
import LevelIcon from '~/components/card/LevelIcon.vue'

// The star of Level and Rank is filled, Link keeps its link icon (#199).

enableAutoUnmount(afterEach)

describe('CardLevelIcon', () => {
  it.each(['level', 'rank'] as const)('draws a filled star for %s, in the caller\'s size and color', async (kind) => {
    const component = await mountSuspended(LevelIcon, { props: { kind }, attrs: { class: 'size-3 text-secondary' } })

    const star = component.find('svg')
    expect(star.attributes('fill')).toBe('currentColor')
    expect(star.attributes('stroke')).toBe('currentColor')
    expect(star.attributes('aria-hidden')).toBe('true')
    expect(star.classes()).toEqual(expect.arrayContaining(['size-3', 'text-secondary']))
    expect(star.find('path').exists()).toBe(true)
    expect(component.findComponent(UIcon).exists()).toBe(false)
  })

  it('draws the link icon for link', async () => {
    const component = await mountSuspended(LevelIcon, { props: { kind: 'link' }, attrs: { class: 'size-3 text-secondary' } })

    const icon = component.findComponent(UIcon)
    expect(icon.props('name')).toBe('i-lucide-link')
    expect(icon.attributes('aria-hidden')).toBe('true')
    expect(icon.classes()).toEqual(expect.arrayContaining(['size-3', 'text-secondary']))
  })
})
