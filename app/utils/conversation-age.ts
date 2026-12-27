import type { AssistantConversationListItem } from '~~/shared/assistant-chat'

export const CONVERSATION_AGES = ['today', 'yesterday', 'lastWeek', 'older'] as const
export type ConversationAge = typeof CONVERSATION_AGES[number]

export interface ConversationGroup {
  age: ConversationAge
  items: AssistantConversationListItem[]
}

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
/** Up to here a time reads "vor 5 Wochen"; from then on it is a date. */
const RELATIVE_MAX_DAYS = 42

function ageOf(time: number, now: Date): ConversationAge {
  // Midnights by calendar arithmetic, not by subtracting 24 hours: a day with a
  // clock change is 23 or 25 hours long.
  const midnight = (daysAgo: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime()
  if (time >= midnight(0)) {
    return 'today'
  }
  if (time >= midnight(1)) {
    return 'yesterday'
  }
  return time >= midnight(7) ? 'lastWeek' : 'older'
}

/** The conversations by local calendar day, in the order they come; groups without any are left out. */
export function groupConversationsByAge(items: AssistantConversationListItem[], now: number): ConversationGroup[] {
  const today = new Date(now)
  return CONVERSATION_AGES
    .map(age => ({ age, items: items.filter(item => ageOf(new Date(item.updatedAt).getTime(), today) === age) }))
    .filter(group => group.items.length > 0)
}

/** "vor 2 Std." / "2 hr. ago"; null when the time is too far back and a date says more. Under a minute, or ahead of this clock: "jetzt" / "now". */
export function formatRelativeTime(iso: string, now: number, locale: string): string | null {
  const elapsed = Math.max(0, now - new Date(iso).getTime())
  const days = Math.floor(elapsed / DAY_MS)
  if (days >= RELATIVE_MAX_DAYS) {
    return null
  }
  if (elapsed < MINUTE_MS) {
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' }).format(0, 'second')
  }
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'always', style: 'short' })
  if (elapsed < HOUR_MS) {
    return format.format(-Math.floor(elapsed / MINUTE_MS), 'minute')
  }
  if (days < 1) {
    return format.format(-Math.floor(elapsed / HOUR_MS), 'hour')
  }
  return days < 7 ? format.format(-days, 'day') : format.format(-Math.floor(days / 7), 'week')
}
