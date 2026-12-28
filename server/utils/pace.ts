import { setImmediate } from 'node:timers/promises'

const TURN_MS = 20

/**
 * For long work on the server's one thread (ADR 0040): call the returned
 * function between the steps. It lets waiting requests through whenever the
 * work has held the thread for 20 ms.
 */
export function createPace(): () => Promise<void> {
  let since = performance.now()
  return async () => {
    if (performance.now() - since >= TURN_MS) {
      await setImmediate()
      since = performance.now()
    }
  }
}
