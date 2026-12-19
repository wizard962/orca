import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve, isAbsolute, relative, sep } from 'node:path'
import { opendir, realpath } from 'node:fs/promises'

const python = join(
  homedir(),
  '.local/share/vetta-ocr/runtime-v1',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'
)

export class Job {
  id = randomUUID()
  state = 'running'
  text = ''

  finish(state, text) {
    if (this.state !== 'running') {
      return false
    }
    this.state = state
    this.text = text
    return true
  }

  stop(reason = 'cancelled') {
    if (this.finish(reason, reason)) {
      this.child?.kill('SIGKILL')
    }
  }

  view(index = 0) {
    const count = Math.max(1, Math.ceil(this.text.length / 3500))
    return {
      jobId: this.id,
      state: this.state,
      count,
      index,
      text: this.text.slice(index * 3500, (index + 1) * 3500)
    }
  }
}

let current

export function deactivate() {
  current?.stop()
}

async function workspace(orca) {
  const context = await orca.host.call('workspace.readContext')
  const { workspaces } = await orca.host.call('workspace.list')
  const row = workspaces.find((w) => w.id === context?.workspaceId)
  if (!row || (row.hostId !== 'local' && row.hostId !== null) || !isAbsolute(row.path)) {
    throw new Error('Select a local workspace')
  }
  return realpath(row.path)
}

export default function activate(orca) {
  const status = (text) => orca.host.call('statusBar.update', { id: 'model', text }).catch(() => {})
  const publish = (job) => orca.panels.post('ocr.progress', job.view())

  function start(request) {
    if (current?.state === 'running') {
      throw new Error('OCR busy')
    }
    const scratch = mkdtempSync(join(tmpdir(), 'vetta-ocr-'))
    const job = new Job()
    current = job
    void status(request.action === 'status' ? 'OCR …' : 'OCR running')
    const child = spawn(python, ['-I', '-m', 'vetta_ocr.runtime'], { windowsHide: true })
    job.child = child
    const timer = setTimeout(() => job.stop('timeout'), 180000)
    let output = ''
    let error = ''
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify({ ...request, scratch }))
    child.stdout.setEncoding('utf8').on('data', (data) => {
      output += data
    })
    child.stderr.setEncoding('utf8').on('data', (data) => {
      error = (error + data).slice(-1000)
      if (job.state === 'running' && data.startsWith('Processed')) {
        job.text = data.trim()
        publish(job)
      }
    })
    child.on('error', (err) => {
      error = err.code === 'ENOENT' ? 'Run install.py first' : err.message
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      rmSync(scratch, { recursive: true, force: true })
      try {
        if (code !== 0) {
          throw new Error(error || 'OCR failed')
        }
        const result = JSON.parse(output)
        if (result.ready === false) {
          throw new Error(result.error)
        }
        job.finish(
          'done',
          result.ready
            ? 'PP-OCRv5 ready'
            : (result.text ??
                result.pages.map((p) => `Page ${p.page} · ${p.source}\n${p.text}`).join('\n\n'))
        )
      } catch (err) {
        job.finish('failed', err.message)
      }
      if (current === job) {
        void status(job.state === 'done' ? 'OCR ready' : `OCR ${job.state}`)
        publish(job)
      }
    })
    return job.view()
  }

  orca.panels.handle('ocr.files', async ({ directory }) => {
    const root = await workspace(orca)
    const path = await realpath(resolve(root, directory || '.'))
    const rel = relative(root, path)
    if (isAbsolute(rel) || rel.split(sep)[0] === '..') {
      throw new Error('Outside workspace')
    }
    const files = []
    for await (const entry of await opendir(path)) {
      if (entry.isFile() && /\.(pdf|png|jpe?g|webp|bmp|tiff?)$/i.test(entry.name)) {
        files.push(join(rel, entry.name))
        if (files.length === 100) {
          break
        }
      }
    }
    return files.sort()
  })
  orca.panels.handle('ocr.start', async ({ action, file, directory, pageRange }) => {
    if (action === 'status') {
      return start({ action })
    }
    if (action === 'import' && isAbsolute(directory)) {
      return start({ action, directory })
    }
    if (action !== 'read' || !file) {
      throw new Error('Check file or model directory')
    }
    const root = await workspace(orca)
    return start({
      action: /\.pdf$/i.test(file) ? 'pdf' : 'image',
      workspace: root,
      filePath: resolve(root, file),
      pageRange
    })
  })
  orca.panels.handle('ocr.job', ({ jobId, index, cancel }) => {
    if (jobId && jobId !== current.id) {
      throw new Error('Job expired')
    }
    if (cancel && jobId) {
      current.stop()
    }
    return current.view(index)
  })
  start({ action: 'status' })
}
