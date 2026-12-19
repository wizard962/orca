import * as path from 'node:path'
import { readConfigFileSignatureEntry } from '../../../github/repositories/local-git-config-signature-files'
import type { GitRuntimeOptions } from '../../command-runner/git-runtime-options'
import { readStampWithinDeadline, type StampProbes } from './deadline-bounded-stamp'
import {
  canProveUnchangedByStamp,
  readHostFilesStamp,
  type WorktreeDiffStamp
} from './worktree-diff-stamp'
import { resolveConfigLocations, type ConfigLocations } from './stamped-git-config-parser'

const configStampProbes: StampProbes = new Map()
const configLocationProbes: StampProbes<ConfigLocations> = new Map()

export function invalidateConfigStampProbes(): void {
  configStampProbes.clear()
  configLocationProbes.clear()
}

export function readConfigLocations(
  worktreePath: string,
  options: GitRuntimeOptions
): Promise<ConfigLocations | null> {
  const probeKey = JSON.stringify([
    worktreePath,
    options.wslDistro ?? '',
    process.env.GIT_DIR ?? '',
    process.env.GIT_COMMON_DIR ?? ''
  ])
  return readStampWithinDeadline(configLocationProbes, probeKey, () =>
    resolveConfigLocations(worktreePath, options)
  )
}

export function readConfigFilesStamp(
  scopeKey: string,
  files: readonly string[]
): Promise<WorktreeDiffStamp | null> {
  return readStampWithinDeadline(configStampProbes, JSON.stringify([scopeKey, files]), () =>
    readHostFilesStamp(files)
  )
}

// A newly written repository config is common after checkout. Sign its bytes only while stat is racy.
export function readWorktreeConfigStamp(
  key: string,
  files: readonly string[],
  commonDir: string
): Promise<WorktreeDiffStamp | null> {
  return readStampWithinDeadline(
    configStampProbes,
    JSON.stringify([key, files, commonDir]),
    async () => {
      const stamp = await readHostFilesStamp(files)
      if (
        !stamp ||
        canProveUnchangedByStamp(stamp) ||
        commonDir.startsWith('\\\\') ||
        commonDir.startsWith('//')
      ) {
        return stamp
      }
      const config = path.join(commonDir, 'config')
      if (files[0] !== config) {
        return stamp
      }
      try {
        const [rest, local] = await Promise.all([
          readHostFilesStamp(files.slice(1)),
          readConfigFileSignatureEntry(config)
        ])
        if (!rest || !local.stats?.contentHash) {
          return stamp
        }
        return { ...rest, value: JSON.stringify([local.signature, rest.value]) }
      } catch {
        return stamp
      }
    }
  )
}
