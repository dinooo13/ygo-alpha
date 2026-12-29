// Client only, and in memory: it is on its way from one page to the next.
let waiting: string | null = null

/**
 * A question written or picked outside the assistant (the dashboard, #240). It
 * opens a new chat with the text in the composer, where the user sends it: it is
 * never sent by itself, and no link can bring one along (ADR 0050).
 */
export function askAssistant(text: string) {
  waiting = text
  return navigateTo('/assistant?new=1')
}

/** The waiting question, once. */
export function takeAssistantPrompt(): string | null {
  const text = waiting
  waiting = null
  return text
}
