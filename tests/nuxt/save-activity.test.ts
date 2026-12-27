import { describe, expect, it } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { useQueuedWrites } from '~/composables/useQueuedWrites'
import { useSaveActivity } from '~/composables/useSaveActivity'

// One save status over several write queues: the wishlist's rows (#199).
function deferred() {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('useSaveActivity', () => {
  it('counts the writes of several queues until each has settled', async () => {
    const { pending, failed, track } = useSaveActivity()
    const [first, second] = [deferred(), deferred()]
    expect(pending.value).toBe(0)

    track(useQueuedWrites().enqueue(() => first.promise))
    track(useQueuedWrites().enqueue(() => second.promise))
    expect(pending.value).toBe(2)

    second.resolve()
    await flushPromises()
    expect(pending.value).toBe(1)

    first.resolve()
    await flushPromises()
    expect(pending.value).toBe(0)
    expect(failed.value).toBe(false)
  })

  it('hands back the write\'s own result', async () => {
    const { track } = useSaveActivity()
    const { enqueue } = useQueuedWrites()

    expect(await track(enqueue(async () => 'done'))).toEqual({ ok: true, value: 'done', latest: true })
  })

  it('reports a failure together with the end of its write, and keeps it when another write lands', async () => {
    const { pending, failed, track } = useSaveActivity()
    const [first, second] = [deferred(), deferred()]
    const seen: Array<[number, boolean]> = []
    watch([pending, failed], ([count, hasFailed]) => {
      seen.push([count, hasFailed])
    })

    track(useQueuedWrites().enqueue(() => first.promise))
    track(useQueuedWrites().enqueue(() => second.promise))
    await flushPromises()
    first.reject(new Error('offline'))
    await flushPromises()
    second.resolve()
    await flushPromises()

    // Never `[1, false]`: that would read as a write that worked.
    expect(seen).toEqual([[2, false], [1, true], [0, true]])
  })

  it('clears the failure when the next write starts', async () => {
    const { pending, failed, track } = useSaveActivity()
    const { enqueue } = useQueuedWrites()

    await track(enqueue(() => Promise.reject(new Error('offline'))))
    expect(failed.value).toBe(true)

    const retry = track(enqueue(async () => {}))
    expect(failed.value).toBe(false)
    expect(pending.value).toBe(1)
    await retry
    expect(pending.value).toBe(0)
    expect(failed.value).toBe(false)
  })

  it('settles once no tracked write is out', async () => {
    const { track, settled } = useSaveActivity()
    await settled()
    const [first, second] = [deferred(), deferred()]
    track(useQueuedWrites().enqueue(() => first.promise))
    track(useQueuedWrites().enqueue(() => second.promise))
    let done = false
    void settled().then(() => {
      done = true
    })

    first.resolve()
    await flushPromises()
    expect(done).toBe(false)
    second.reject(new Error('offline'))
    await flushPromises()
    expect(done).toBe(true)
  })
})
