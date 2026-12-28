export interface TimeOfDay {
  hour: number
  minute: number
}

/** Also the longest a changed system clock goes unnoticed. */
const MAX_WAIT_MS = 60_000

/** `04:00` or `4:00`; `null` when it isn't a time. */
export function parseTimeOfDay(value: string): TimeOfDay | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  const hour = Number(match?.[1])
  const minute = Number(match?.[2])
  return match && hour < 24 && minute < 60 ? { hour, minute } : null
}

/** The first moment after `after` with that time of day, in the process's time zone. */
export function nextOccurrence({ hour, minute }: TimeOfDay, after: Date): Date {
  const onDay = (offset: number) =>
    new Date(after.getFullYear(), after.getMonth(), after.getDate() + offset, hour, minute)
  const today = onDay(0)
  return today > after ? today : onDay(1)
}

export interface DailyUpdate {
  /** In front of each log line: "[catalog]". */
  tag: string
  /** The environment variable the setting comes from. */
  variable: string
  /** Time of day; '' = off. */
  setting: string
  /** Does the work and says in one line how it went. */
  update: () => Promise<string>
}

/**
 * Runs `update` every day at `setting` (ADR 0040) and logs how it went. Empty
 * = off; an invalid time is logged and off as well. A failed update waits for
 * the next day. Returns a function that stops it.
 */
export function startDailyUpdate({ tag, variable, setting, update }: DailyUpdate): () => void {
  if (setting.trim() === '') {
    return () => {}
  }
  const time = parseTimeOfDay(setting)
  if (!time) {
    console.error(`${tag} ${variable} is "${setting}", which is not a time like 04:00. The automatic update is off.`)
    return () => {}
  }

  const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
  const label = `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`
  console.log(`${tag} Automatic update is on: every day at ${label} (${timeZone}).`)

  let timer: NodeJS.Timeout
  let checkedUntil = new Date()

  async function tick() {
    const now = new Date()
    const due = nextOccurrence(time!, checkedUntil) <= now
    checkedUntil = now
    if (due) {
      try {
        console.log(`${tag} Automatic update finished: ${await update()}`)
      }
      catch (error) {
        console.error(`${tag} Automatic update failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    wait()
  }

  let stopped = false
  function wait() {
    if (!stopped) {
      const remaining = nextOccurrence(time!, checkedUntil).getTime() - Date.now()
      timer = setTimeout(tick, Math.min(Math.max(remaining, 0), MAX_WAIT_MS))
    }
  }
  wait()

  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
