import { withDeadlineAndSignal } from './git-cat-file-batch-ownership'
import type { GitCatFileBatchWorker } from './git-cat-file-batch-worker'
import type { BatchBlobOutcome } from './git-cat-file-batch-framing'

type TreeEntries = Map<string, string | null>
const pending = new WeakMap<GitCatFileBatchWorker, Map<string, Promise<TreeEntries | null>>>()
const MAX_TREE_BYTES = 512 * 1024
const FALLBACK = { kind: 'fallback' } as const

// A missing batch response alone cannot distinguish an absent path from a missing object.
export async function readBatchTreeProof(
  worker: GitCatFileBatchWorker,
  oid: string,
  spec: string,
  signal?: AbortSignal
): Promise<BatchBlobOutcome> {
  const prefix = `${oid}^{tree}:`
  if (!spec.startsWith(prefix) || signal?.aborted) {
    return FALLBACK
  }
  const path = spec.slice(prefix.length)
  const slash = path.lastIndexOf('/')
  const name = path.slice(slash + 1)
  if (!name || path.split('/').some((part) => !part || part === '.' || part === '..')) {
    return FALLBACK
  }
  const parent = slash === -1 ? `${oid}^{tree}` : prefix + path.slice(0, slash)
  let reads = pending.get(worker)
  if (!reads) {
    reads = new Map()
    pending.set(worker, reads)
  }
  let read = reads.get(parent)
  if (!read) {
    read = worker
      .request(parent, MAX_TREE_BYTES)
      .then((tree) => (tree.kind === 'tree' ? parseBatchTree(tree.buffer, tree.oidBytes) : null))
      .finally(() => reads.delete(parent))
    reads.set(parent, read)
  }
  const entries = await withDeadlineAndSignal(read, 15000, signal, null)
  if (!entries || signal?.aborted) {
    return FALLBACK
  }
  const gitlink = entries.get(Buffer.from(name).toString('latin1'))
  if (gitlink === undefined) {
    return { kind: 'absent' }
  }
  return gitlink ? { kind: 'gitlink', oid: gitlink } : FALLBACK
}

// Preserve raw name bytes as latin1 keys; Git paths need not be valid UTF-8.
export function parseBatchTree(tree: Buffer, oidBytes: number): TreeEntries | null {
  const entries: TreeEntries = new Map()
  if (oidBytes !== 20 && oidBytes !== 32) {
    return null
  }
  let offset = 0
  while (offset < tree.length) {
    const space = tree.indexOf(32, offset)
    if (space === -1) {
      return null
    }
    const mode = tree.toString('latin1', offset, space)
    const nul = tree.indexOf(0, space + 1)
    if (
      !/^(40000|100644|100755|120000|160000)$/.test(mode) ||
      nul <= space + 1 ||
      nul + 1 + oidBytes > tree.length
    ) {
      return null
    }
    offset = nul + 1 + oidBytes
    const entry = tree.toString('latin1', space + 1, nul)
    if (entries.has(entry) || entry.includes('/') || entry === '.' || entry === '..') {
      return null
    }
    entries.set(entry, mode === '160000' ? tree.toString('hex', nul + 1, offset) : null)
  }
  return entries
}
