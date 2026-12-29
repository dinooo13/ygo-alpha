// Client only, and in memory: it is on its way from one page to the next.
let waiting: { text: string } | null = null

/**
 * A question written or picked outside the assistant (the dashboard, #240). It
 * opens a new chat with the text in the composer, where the user sends it: it is
 * never sent by itself, and no link can bring one along (ADR 0050).
 */
export async function askAssistant(text: string) {
  const question = { text }
  waiting = question
  const failure = await navigateTo('/assistant?new=1')
  // The user went somewhere else meanwhile: a later chat doesn't start with it.
  if (failure && waiting === question) {
    waiting = null
  }
}

/** The waiting question, once. */
export function takeAssistantPrompt(): string | null {
  const text = waiting?.text ?? null
  waiting = null
  return text
}
