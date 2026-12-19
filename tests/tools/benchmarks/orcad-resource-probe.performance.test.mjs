import { spawn, execFile } from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { trackGitSpawns } from './orcad-resource-probe.mjs'

it('counts successful asynchronous Git launches through both Node APIs', async () => {
  const counter = trackGitSpawns()
  try {
    const child = spawn('git', ['--version'], { stdio: 'ignore', windowsHide: true })
    expect((await once(child, 'exit'))[0]).toBe(0)
    await promisify(execFile)('git', ['--version'], { windowsHide: true })
    await promisify(execFile)(process.execPath, ['--version'], { windowsHide: true })
    expect(counter.read()).toBe(2)
  } finally {
    counter.close()
  }
})
