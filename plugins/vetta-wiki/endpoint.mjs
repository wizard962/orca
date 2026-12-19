import { randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readdir, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

async function privateDirectory(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const st = await lstat(dir)
  if (
    !st.isDirectory() ||
    (process.platform !== 'win32' && (st.uid !== process.getuid() || (st.mode & 0o077) !== 0))
  ) {
    throw new Error(`Vetta Wiki requires a private, user-owned directory: ${dir}`)
  }
}

async function removeOwner(lock, owner) {
  // The unique filename prevents a competing reclaimer from removing a new owner's marker.
  if (owner) {
    await unlink(join(lock, owner))
  }
  await rmdir(lock).catch((e) => {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) {
      throw e
    }
  })
}

async function reclaim(lock) {
  const st = await lstat(lock)
  if (!st.isDirectory()) {
    throw new Error('Invalid Wiki worker lock')
  }
  const names = await readdir(lock)
  const owner = names[0]
  if (owner) {
    const pid = Number(/^(\d+)-[a-f0-9-]+$/.exec(owner)?.[1])
    if (names.length !== 1 || !Number.isSafeInteger(pid) || pid <= 0) {
      throw new Error('Invalid Wiki worker lock')
    }
    try {
      process.kill(pid, 0)
      throw new Error('Wiki worker already running')
    } catch (e) {
      if (e.code !== 'ESRCH') {
        throw e
      }
    }
  }
  await removeOwner(lock, owner)
}

export async function acquireEndpoint(home) {
  const dir = join(home, '.vetta-wiki')
  await privateDirectory(dir)
  const lock = join(dir, 'writer.lock')
  const staging = await mkdtemp(join(dir, 'writer-'))
  const owner = `${process.pid}-${randomUUID()}`
  try {
    await writeFile(join(staging, owner), '', { mode: 0o600, flag: 'wx' })
    // Publish a non-empty directory in one operation. A live lock cannot be replaced.
    try {
      await rename(staging, lock)
    } catch (e) {
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM', 'EACCES'].includes(e.code)) {
        throw e
      }
      await reclaim(lock)
      await rename(staging, lock)
    }
  } catch (e) {
    await removeOwner(staging, owner).catch(() => {})
    throw e
  }
  const endpoint = join(dir, 'endpoint.json')
  return {
    async publish(port, key) {
      const temp = join(dir, `${owner}.tmp`)
      try {
        await writeFile(temp, JSON.stringify({ port, key, pid: process.pid }), {
          mode: 0o600,
          flag: 'wx'
        })
        await rename(temp, endpoint)
      } finally {
        await unlink(temp).catch(() => {})
      }
    },
    async release() {
      try {
        await unlink(endpoint).catch((e) => {
          if (e.code !== 'ENOENT') {
            throw e
          }
        })
      } finally {
        await removeOwner(lock, owner)
      }
    }
  }
}
