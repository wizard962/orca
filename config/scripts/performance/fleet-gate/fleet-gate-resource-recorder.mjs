import { randomUUID } from 'node:crypto'

export function createRecorder(read, capacity = 720, timeoutMs = 4000) {
  const session = randomUUID()
  const slots = Array.from({ length: capacity })
  let count = 0,
    dropped = 0,
    active = null,
    closed = false
  async function sample() {
    if (closed) {
      return
    }
    if (active) {
      dropped++
      return
    }
    const controller = new AbortController()
    active = controller
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()
    try {
      const { rss, heapUsed, external, cpuUs, watchers, lagMs, gitSpawns } = await read(
        controller.signal
      )
      if (controller.signal.aborted || closed) {
        dropped++
        return
      }
      const values = [rss, heapUsed, external, cpuUs, watchers, lagMs, gitSpawns]
      if (!values.every(Number.isFinite)) {
        dropped++
        return
      }
      slots[count++ % capacity] = {
        time: Date.now(),
        rss,
        heapUsed,
        external,
        cpuUs,
        watchers,
        lagMs,
        gitSpawns
      }
    } catch {
      dropped++
    } finally {
      clearTimeout(timer)
      active = null
    }
  }
  return {
    sample,
    close() {
      closed = true
      active?.abort()
      slots.fill(undefined)
      count = 0
    },
    snapshot() {
      const start = Math.max(count - capacity, 0)
      return {
        version: 1,
        session,
        dropped,
        overwritten: start,
        samples: Array.from({ length: count - start }, (_, i) => slots[(start + i) % capacity])
      }
    }
  }
}
