<script setup lang="ts">
/**
 * The layers of a rarity's look (ADR 0045), over the image of a drawn card in
 * `CardFloatingImage`. Their order is the order they are blended in. Decorative:
 * the rarity is written next to the card.
 */
import type { CardFoil, CardNameMetal } from '~/utils/card-effect/rarity-effect'

const props = defineProps<{
  foil: CardFoil | null
  name: CardNameMetal | null
}>()

const LAYERS: Record<CardFoil, string[]> = {
  smooth: ['artwork', 'card'],
  collector: ['artwork', 'card'],
  gold: ['artwork', 'card', 'frame', 'border'],
  secret: ['artwork', 'sparks'],
  platinum: ['artwork', 'sparks'],
  prismatic: ['artwork', 'sparks'],
  quarter: ['card', 'sparks'],
  starlight: ['card', 'sparks'],
  grandMaster: ['card', 'sparks', 'bands', 'metal'],
  ultimate: ['relief', 'glint'],
  ghost: ['artwork'],
  starfoil: ['card'],
  shatterfoil: ['card'],
  mosaic: ['card'],
  duelTerminal: ['card'],
}

const layers = computed(() => [
  ...props.foil ? LAYERS[props.foil] : [],
  ...props.name ? ['name', 'stamp'] : [],
  // Over the name.
  ...props.foil === 'platinum' || props.foil === 'prismatic' ? ['sparkle'] : [],
])
</script>

<template>
  <span
    v-for="layer in layers"
    :key="layer"
    :class="`fx-${layer}`"
    aria-hidden="true"
  />
</template>
