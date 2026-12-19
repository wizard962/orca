import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { loadavg, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import watcher from '@parcel/watcher'
import { createJiti } from 'jiti'

assert.equal(process.env.ORCA_BACKGROUND_LAUNCH, '1')
const load = createJiti(import.meta.url)
const { RuntimeSubscriptionRegistry } = await load.import(
  '../../../../src/main/runtime/client/runtime-subscription-registry.ts'
)
const { runFileWatchStream } = await load.import(
  '../../../../src/main/runtime/rpc/methods/files/file-watch-stream-lifecycle.ts'
)
const registry = new RuntimeSubscriptionRegistry()
const folder = await realpath(await mkdtemp(join(tmpdir(), 'orca-watch-')))
const listeners = new Set()
const events = []
const loadStart = loadavg()
let error

// Inject a shared native source at the runtime boundary. No network or Electron is involved.
const runtime = {
  registerSubscriptionCleanup: registry.register.bind(registry),
  cleanupSubscription: registry.cleanup.bind(registry),
  cleanupSubscriptionAndWait: registry.cleanupAndWait.bind(registry),
  async watchFileExplorer(root, receive) {
    assert.equal(root, folder)
    listeners.add(receive)
    return async () => {
      listeners.delete(receive)
    }
  }
}
function connect(id) {
  const stream = runFileWatchStream({
    runtime,
    worktree: folder,
    connectionId: id,
    subscriptionId: id,
    batchCadence: 'interval',
    emit({ type, events: changes }) {
      events.push({
        ms: performance.now(),
        id,
        type,
        paths: changes?.map((e) => basename(e.absolutePath))
      })
    }
  })
  return async () => {
    registry.cleanupForConnection(id)
    await registry.cleanupAndWait(id)
    await stream
    assert.equal(events.filter((e) => e.id === id && e.type === 'end').length, 1)
  }
}
async function waitFor(predicate) {
  for (let i = 0; i < 500; i++) {
    if (error) {
      throw error
    }
    if (predicate()) {
      return
    }
    await delay(10)
  }
  throw new Error('Timed out waiting for file stream')
}
const samples = []
const subscription = await watcher.subscribe(folder, (err, changes) => {
  if (err) {
    error = err
    return
  }
  const batch = changes.map((e) => ({ kind: e.type, absolutePath: e.path }))
  for (const receive of listeners) {
    receive(batch)
  }
})
try {
  const closeObserver = connect('observer')
  for (let i = 1; i <= 50; i++) {
    const id = `client-${i}`
    const close = connect(id)
    await waitFor(() => events.some((e) => e.id === id && e.type === 'ready'))
    const path = `${i}.txt`
    const start = performance.now()
    await writeFile(join(folder, path), 'sample')
    await waitFor(() =>
      [id, 'observer'].every((client) =>
        events.some((e) => e.id === client && e.paths?.includes(path))
      )
    )
    const deliveredMs = performance.now() - start
    const before = listeners.size
    await close()
    samples.push({ i, before, after: listeners.size, deliveredMs })
  }
  await closeObserver()
  assert.equal(listeners.size, 0)
  const paths = events.flatMap((e) => e.paths ?? [])
  const expected = samples.flatMap(({ i }) => [`${i}.txt`, `${i}.txt`])
  const extraDeliveries = paths.length - expected.length
  assert(samples.every((s) => s.before === 2 && s.after === 1))
  console.log(
    JSON.stringify(
      {
        loadStart,
        loadEnd: loadavg(),
        extraDeliveries,
        remaining: listeners.size,
        samples,
        events
      },
      null,
      2
    )
  )
} finally {
  await subscription.unsubscribe()
  await rm(folder, { recursive: true, force: true })
}
