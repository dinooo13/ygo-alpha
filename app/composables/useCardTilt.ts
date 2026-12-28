import type { CSSProperties } from 'vue'

const MAX_TILT_DEG = 8

/**
 * A card that tilts towards the pointer (ADR 0016: motion is a reward). Up
 * to ±8°, updated once per animation frame, and only on devices with a
 * hovering pointer that don't ask for reduced motion — elsewhere `style`
 * stays empty and the handlers do nothing. `light` is where the pointer is, in
 * percent of the card, for what shines on it (ADR 0045); null without one.
 */
export function useCardTilt() {
  const pointer = ref<{ x: number, y: number } | null>(null)
  let frame = 0

  function enabled(): boolean {
    return import.meta.client
      && window.matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches
  }

  function onMove(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || !enabled()) {
      return
    }
    const target = event.currentTarget as HTMLElement
    const { clientX, clientY } = event
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      const box = target.getBoundingClientRect()
      pointer.value = { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height }
    })
  }

  function onLeave() {
    cancelAnimationFrame(frame)
    pointer.value = null
  }

  onBeforeUnmount(() => cancelAnimationFrame(frame))

  const style = computed<CSSProperties>(() => {
    if (!pointer.value) {
      return {}
    }
    const { x, y } = pointer.value
    const degrees = (value: number) => (value * 2 * MAX_TILT_DEG).toFixed(2)
    return { transform: `perspective(900px) rotateX(${degrees(0.5 - y)}deg) rotateY(${degrees(x - 0.5)}deg)` }
  })

  const light = computed(() => pointer.value && {
    x: `${(pointer.value.x * 100).toFixed(1)}%`,
    y: `${(pointer.value.y * 100).toFixed(1)}%`,
  })

  return { style, light, onMove, onLeave }
}
