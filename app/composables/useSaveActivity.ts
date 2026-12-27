import type { QueuedWriteResult } from '~/composables/useQueuedWrites'

/**
 * One save status for several write queues (#199): the wishlist's rows each
 * have their own `useQueuedWrites`, the page header shows one
 * `LayoutSaveStatus`. The page owns the state and hands `track` to the rows,
 * so a write still counts after its row is gone (a removal).
 *
 * - `pending`: tracked writes that haven't settled, over all rows.
 * - `failed`: a write failed since the last one started; a new write clears it.
 */
export function useSaveActivity() {
  const pending = ref(0)
  const failed = ref(false)

  /** Counts a queued write until it settles, and hands the same promise back. */
  function track<T>(write: Promise<QueuedWriteResult<T>>): Promise<QueuedWriteResult<T>> {
    failed.value = false
    pending.value += 1
    // `enqueue` never rejects; a failure comes back as `ok: false`. Both
    // values change together, so a failure never shows as "Gespeichert".
    void write.then((result) => {
      if (!result.ok) {
        failed.value = true
      }
      pending.value -= 1
    })
    return write
  }

  return { pending: readonly(pending), failed: readonly(failed), track }
}

/** `track` of `useSaveActivity`, as a function prop. */
export type TrackSave = ReturnType<typeof useSaveActivity>['track']
