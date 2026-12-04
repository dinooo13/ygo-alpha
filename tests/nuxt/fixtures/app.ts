import { defineComponent, h, nextTick, reactive, type Component } from 'vue'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import type { VueWrapper } from '@vue/test-utils'
import { UApp } from '#components'
import { expectRouteKept } from './route'

/** As `mountSuspended`'s options, with `route` as a path only, so it can be checked. */
type MountOptions = Omit<NonNullable<Parameters<typeof mountSuspended>[1]>, 'route'> & { route?: string }

/**
 * `mountSuspended` inside `UApp`, as the real app renders: Nuxt UI's tooltips
 * (the inventory rows' and tiles' icon buttons, #197) throw without the
 * provider it gives. `props` go to `component`, and so does the returned
 * wrapper's `setProps`; read its emits from `wrapper.findComponent(component)`.
 * With a `route`, it checks the page stayed there, as `mountAtRoute` does.
 */
export async function mountInApp(component: Component, options: MountOptions = {}): Promise<VueWrapper> {
  const { props, ...rest } = options as MountOptions & { props?: Record<string, unknown> }
  const state = reactive<Record<string, unknown>>({ ...props })
  const InApp = defineComponent({
    name: 'MountInApp',
    setup: () => () => h(UApp, null, { default: () => h(component, state) }),
  })
  const wrapper = await mountSuspended(InApp, rest) as unknown as VueWrapper
  if (rest.route !== undefined) expectRouteKept(rest.route)
  wrapper.setProps = async (next: Record<string, unknown>) => {
    Object.assign(state, next)
    await nextTick()
  }
  return wrapper
}
