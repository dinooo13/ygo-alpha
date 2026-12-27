const warned = new Set<string>()

/** Logs a message once per process — for a configuration mistake that is read again on every request. */
export function warnOnce(message: string): void {
  if (!warned.has(message)) {
    warned.add(message)
    console.warn(message)
  }
}
