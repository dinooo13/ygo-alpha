<script setup lang="ts">
/**
 * "Testhand" (#195): the header button and its dialog. Every open shuffles
 * the rows as the editor shows them (changes not yet saved included) and
 * deals an opening hand; "Karte ziehen" draws on from the same shuffle.
 * A deck change while the dialog is open waits for the next deal, so the hand
 * on screen never changes by itself. Nothing is stored.
 */
import type { ComponentPublicInstance } from 'vue'
import { cardFrame } from '~~/shared/card-frame'
import type { CardDetailPreview } from '~/utils/card-detail'
import { cryptoRandomInt, dealHand, drawOne, HAND_SIZE } from '~/utils/test-hand'
import type { HandState, RandomInt, TurnOrder } from '~/utils/test-hand'

interface TestHandCard extends CardDetailPreview {
  imageDe?: string | null
  catalogCardId: number
  quantity: number
}

const props = defineProps<{
  /** The Main Deck's rows. */
  cards: readonly TestHandCard[]
  /** Replaces the crypto random source in tests. */
  randomInt?: RandomInt
}>()

const { t, n } = useI18n()
const { cardName } = useCardText()
const count = useCount()

const TURNS: readonly TurnOrder[] = ['first', 'second']

const open = ref(false)
const turn = ref<TurnOrder>('first')
const state = shallowRef<HandState<TestHandCard>>({ hand: [], library: [] })
// Part of the tile keys: a new hand gets new tiles, a draw keeps the old ones.
const dealId = ref(0)

const deckSize = computed(() => state.value.hand.length + state.value.library.length)
const libraryIsEmpty = computed(() => state.value.library.length === 0)
const emptyLibraryText = computed(() => {
  if (!libraryIsEmpty.value) {
    return ''
  }
  return count(deckSize.value < HAND_SIZE[turn.value] ? 'decks.testHand.shortDeck' : 'decks.testHand.deckEmpty', deckSize.value)
})

// Emptied first, so the same text twice in a row is announced twice.
const announcement = ref('')
async function announce(text: string) {
  announcement.value = ''
  await nextTick()
  announcement.value = [text, emptyLibraryText.value].filter(Boolean).join(' ')
}

function deal() {
  state.value = dealHand(props.cards, HAND_SIZE[turn.value], props.randomInt ?? cryptoRandomInt)
  dealId.value++
  // An empty deck announces nothing, not the last hand either.
  announcement.value = ''
  if (deckSize.value > 0) {
    announce(t('decks.testHand.announce.dealt', {
      cards: state.value.hand.map(card => cardName(card)).join(', '),
      rest: n(state.value.library.length, 'integer'),
    }))
  }
}

watch(open, (isOpen) => {
  if (isOpen) {
    deal()
  }
})

function setTurn(value: TurnOrder) {
  if (turn.value !== value) {
    turn.value = value
    deal()
  }
}

const list = useTemplateRef<HTMLUListElement>('list')

async function draw() {
  if (libraryIsEmpty.value) {
    return
  }
  state.value = drawOne(state.value)
  announce(t('decks.testHand.announce.drawn', {
    card: cardName(state.value.hand.at(-1)!),
    hand: n(state.value.hand.length, 'integer'),
    rest: n(state.value.library.length, 'integer'),
  }))
  await nextTick()
  // Not where the buttons don't stick (see the template): they would scroll away.
  if (window.matchMedia('(min-height: 22rem)').matches) {
    list.value?.lastElementChild?.scrollIntoView({ block: 'nearest' })
  }
}

// Enter right after opening deals again; an empty deck has no such button and
// keeps the dialog's default, the close button.
const newHandButton = useTemplateRef<ComponentPublicInstance>('newHandButton')
function onOpenAutoFocus(event: Event) {
  if (newHandButton.value) {
    event.preventDefault()
    ;(newHandButton.value.$el as HTMLElement).focus()
  }
}

const isCardOpen = ref(false)
const shownCard = shallowRef<TestHandCard | null>(null)
function openCard(card: TestHandCard) {
  shownCard.value = card
  isCardOpen.value = true
}
</script>

<template>
  <!-- Anchored to the top, with a header that never shrinks: the buttons stay
       put when the hand grows a row and when it starts to scroll. The body is
       `relative` to hold the sr-only status: outside its scroll area that
       would let the dialog itself scroll. -->
  <UModal
    v-model:open="open"
    :title="t('decks.testHand.title')"
    :description="t('decks.testHand.description')"
    :content="{ onOpenAutoFocus }"
    :ui="{ content: 'sm:max-w-3xl top-4 sm:top-8 translate-y-0', header: 'shrink-0', wrapper: 'pe-12', body: 'relative', close: 'tap-target' }"
  >
    <UButton
      icon="i-lucide-shuffle"
      color="neutral"
      variant="outline"
      :label="t('decks.testHand.open')"
      class="tap-target"
    />

    <template #body>
      <p
        v-if="deckSize === 0"
        class="text-sm text-muted"
      >
        {{ t('decks.testHand.empty') }}
      </p>

      <template v-else>
        <!-- Sticks to the top of the scrolling body, over its padding: a long
             hand still shows the buttons and what is left in the deck. Not on
             a very short screen, where it would cover the cards. -->
        <div class="[@media(min-height:22rem)]:sticky -top-4 z-20 -mx-4 -mt-4 bg-default px-4 py-3 sm:-top-6 sm:-mx-6 sm:-mt-6 sm:px-6">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <UFieldGroup
              role="group"
              :aria-label="t('decks.testHand.turn.label')"
              class="max-sm:w-full"
            >
              <UButton
                v-for="option in TURNS"
                :key="option"
                :label="t(`decks.testHand.turn.${option}`, { count: n(HAND_SIZE[option], 'integer') })"
                :color="turn === option ? 'primary' : 'neutral'"
                :variant="turn === option ? 'subtle' : 'outline'"
                :aria-pressed="turn === option"
                class="tap-target max-sm:flex-1"
                @click="setTurn(option)"
              />
            </UFieldGroup>

            <div class="flex gap-2 max-sm:w-full">
              <!-- `aria-disabled`, not `disabled`: the last draw would drop the keyboard focus. -->
              <UButton
                icon="i-lucide-plus"
                color="neutral"
                variant="outline"
                :label="t('decks.testHand.draw')"
                :aria-disabled="libraryIsEmpty ? 'true' : undefined"
                class="tap-target aria-disabled:opacity-40 aria-disabled:grayscale max-sm:flex-1"
                @click="draw"
              />
              <UButton
                ref="newHandButton"
                icon="i-lucide-shuffle"
                :label="t('decks.testHand.newHand')"
                class="tap-target max-sm:flex-1"
                @click="deal"
              />
            </div>
          </div>

          <p class="mt-3 text-sm text-muted tabular-nums">
            {{ count('decks.testHand.inHand', state.hand.length) }} · {{ t('decks.testHand.inDeck', { count: n(state.library.length, 'integer') }) }}
          </p>
          <p
            v-if="emptyLibraryText"
            class="mt-1 text-sm text-toned"
          >
            {{ emptyLibraryText }}
          </p>
        </div>

        <ul
          ref="list"
          class="grid grid-cols-3 gap-2 sm:grid-cols-6 sm:gap-3"
          :aria-label="t('decks.testHand.handLabel')"
          data-testid="test-hand"
        >
          <li
            v-for="(card, index) in state.hand"
            :key="`${dealId}-${index}`"
            class="group relative min-w-0 scroll-mb-4 sm:scroll-mb-6 motion-safe:animate-[scale-in_200ms_var(--ease-out)]"
          >
            <CardThumb
              :src="card.imageSmall"
              :src-de="card.imageDe"
              :alt="cardName(card)"
              size="full"
              loading="eager"
              :frame="cardFrame(card)?.frame"
              :pendulum="cardFrame(card)?.pendulum"
            />
            <!-- Always written out: a scan can be missing or fail to load.
                 The scroll margin keeps a focused name clear of the sticky bar. -->
            <p
              class="mt-1 line-clamp-2 text-xs font-medium break-words text-highlighted"
              :title="cardName(card)"
            >
              <button
                type="button"
                aria-haspopup="dialog"
                class="stretched-link inline text-left transition-colors group-hover:text-primary [@media(min-height:22rem)]:scroll-mt-52 sm:[@media(min-height:22rem)]:scroll-mt-32"
                @click="openCard(card)"
              >
                {{ cardName(card) }}
              </button>
            </p>
          </li>
        </ul>
      </template>

      <p
        class="sr-only"
        role="status"
        aria-live="polite"
      >
        {{ announcement }}
      </p>
    </template>
  </UModal>

  <CardDetailModal
    v-model:open="isCardOpen"
    :card-id="shownCard?.catalogCardId ?? null"
    :preview="shownCard"
    variant="deck"
  />
</template>
