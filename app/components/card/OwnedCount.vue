<script setup lang="ts">
/**
 * "Besitz: x" above a card's "Zum Inventar" button (#187): the copies the
 * user owns across all printings and collections. The line keeps its height
 * when there is nothing to show (no copies, still loading, request failed),
 * so a tile or a button row never moves when the count appears.
 */
const props = withDefaults(defineProps<{
  count?: number
  size?: 'xs' | 'sm'
}>(), {
  count: undefined,
  size: 'xs',
})

const { n } = useI18n()

const visible = computed(() => props.count !== undefined && props.count >= 1)
</script>

<template>
  <p
    class="truncate text-muted"
    data-testid="owned-line"
    :class="size === 'sm' ? 'h-5 text-sm leading-5' : 'h-4 text-xs leading-4'"
  >
    <span
      v-if="visible"
      data-testid="owned-count"
    >
      <i18n-t
        keypath="card.owned"
        scope="global"
      >
        <template #count>
          <span class="font-semibold tabular-nums text-default">{{ n(count!, 'integer') }}</span>
        </template>
      </i18n-t>
    </span>
  </p>
</template>
