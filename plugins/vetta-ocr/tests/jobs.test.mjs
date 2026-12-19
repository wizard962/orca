import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Job } from '../worker.mjs'

test('Orca accepts the entire plugin including MCP contributions', () => {
  const cli = process.env.ORCA_CLI_COMMAND || (process.platform === 'linux' ? 'orca-ide' : 'orca')
  const output = execFileSync(cli, [
    'plugin',
    'validate',
    fileURLToPath(new URL('../', import.meta.url)),
    '--json'
  ])
  assert.equal(JSON.parse(output).result.valid, true)
})

test('late completion cannot resurrect a cancelled or expired job', () => {
  for (const state of ['cancelled', 'timeout']) {
    const job = new Job()
    job.stop(state)
    assert.equal(job.finish('done', 'late result'), false)
    assert.equal(job.view().state, state)
  }
  const done = new Job()
  done.finish('done', `${'文'.repeat(3500)}尾`)
  done.stop()
  assert.equal(done.view(1).text, '尾')
  assert.equal(done.view().state, 'done')
})
