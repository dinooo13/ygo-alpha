import { describe, expect, it } from 'vitest'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import CardCopies from '~/components/card/CardCopies.vue'

const SMALL = 'https://images.example/cards_small/46986414.jpg'
const COUNT = '[data-testid="card-copies-count"]'

describe('CardCopies', () => {
  it.each([[0, 1], [1, 1], [2, 2], [3, 3], [4, 3], [99, 3]])('shows %i copies as %i images', async (quantity, images) => {
    const component = await mountSuspended(CardCopies, { props: { quantity, alt: 'Dark Magician', src: SMALL } })
    expect(component.findAll('img').map(image => image.attributes('src'))).toEqual(Array(images).fill(SMALL))
  })

  it('names the card once and hides the other copies from screen readers', async () => {
    const component = await mountSuspended(CardCopies, {
      props: { quantity: 3, alt: 'Dark Magician', src: SMALL, enlargeable: true },
    })
    expect(component.findAll('img').map(image => image.attributes('alt'))).toEqual(['', '', 'Dark Magician'])
    expect(component.findAll('[aria-hidden="true"] img')).toHaveLength(2)
    // Only the front card can be enlarged.
    expect(component.findAll('button')).toHaveLength(1)
    expect(component.find('button img').attributes('alt')).toBe('Dark Magician')
  })

  it('writes the number on the front card when there are more copies than images', async () => {
    const component = await mountSuspended(CardCopies, { props: { quantity: 3, alt: 'Dark Magician', src: SMALL } })
    expect(component.find(COUNT).exists()).toBe(false)

    await component.setProps({ quantity: 5 })
    expect(component.find(COUNT).text()).toBe('5×')
    // The row's own count is the one that is read out.
    expect(component.find(COUNT).attributes('aria-hidden')).toBe('true')
  })
})
