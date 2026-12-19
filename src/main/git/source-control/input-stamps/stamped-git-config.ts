import * as path from 'node:path'
import { gitConfigEnvSignatureKey } from '../../../github/repositories/local-git-config-signature-files'
import { hasRelocatingGitEnv } from '../resolve-git-dir'
import { BoundedMap } from '../../../../shared/collections/bounded-map'
import { InFlightPromiseDedupe } from '../../../../shared/concurrency/in-flight-promise-dedupe'
import { wslDistroForCommand } from '../../../../shared/file-access/wsl-paths'
import {
  gitReadOptionsForWorktree,
  type GitRuntimeOptions
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { routeLocalGitOptions } from '../../command-runner/host-routing/local-git-runtime-route'
import {
  invalidateConfigStampProbes,
  readConfigLocations,
  readConfigFilesStamp,
  readWorktreeConfigStamp
} from './git-config-stamp-probes'
import { canProveUnchangedByStamp, type WorktreeDiffStamp } from './worktree-diff-stamp'
import {
  getDiscoveredSystemConfigFiles,
  recordDiscoveredSystemConfigFiles
} from './discovered-system-git-config'
import {
  buildConfigCandidates,
  buildStampedGitConfig,
  configFileKey,
  dedupeConfigFiles,
  hasRelativeConfigEnvOverride,
  isWithinDirectory,
  parseStampedGitConfigList,
  repoConfigCacheKey,
  waitBounded,
  type ConfigLocations,
  type StampedGitConfigKey
} from './stamped-git-config-parser'

export type { StampedGitConfigKey }

/** Effective Git config of a worktree whose config inputs the host can stamp. */
export type StampedGitConfig = {
  /** Retained canonical keys; the last value wins, as in Git. A bare boolean key reads as `true`. */
  values: ReadonlyMap<StampedGitConfigKey, string>
  /** Diff driver names that define a non-empty `diff.<driver>.textconv` command. */
  diffTextconvDrivers: ReadonlySet<string>
  /** Host paths of every config input: files Git read, include targets, and standard files it could create. */
  files: readonly string[]
  /** info/attributes and the global attributes file, which shape diffs without being config. */
  attributeFiles: readonly string[]
}

type CachedConfig = {
  config: StampedGitConfig
  /** Null when the read could not prove its files unchanged; the entry then only seeds the next stamp. */
  stamp: WorktreeDiffStamp | null
  gitDir: string
  commonDir: string
  atMs: number
}

type SharedRepoConfig = {
  values: ReadonlyMap<StampedGitConfigKey, string>
  diffTextconvDrivers: ReadonlySet<string>
  sharedFiles: readonly string[]
  stamp: WorktreeDiffStamp
  atMs: number
}

// System config created after a read has no known path to stamp; bound how long that can go unseen.
const STAMPED_GIT_CONFIG_MAX_AGE_MS = 5 * 60_000
const SHARED_REPO_READ_WAIT_MS = 2_000
const cachedConfigs = new BoundedMap<string, CachedConfig>({ maxEntries: 4096 })
const cachedRepoConfigs = new BoundedMap<string, SharedRepoConfig>({ maxEntries: 1024 })
const configReads = new InFlightPromiseDedupe<StampedGitConfig | null>()
const sharedRepoReads = new Map<string, Promise<unknown>>()

export function invalidateConfigReads(): void {
  configReads.clear()
  sharedRepoReads.clear()
  invalidateConfigStampProbes()
}

/** True where Node cannot stamp what Git reads: WSL Git uses the distro's files, not the host's. */
function runsGitInWsl(worktreePath: string, options: GitRuntimeOptions): boolean {
  const routed = routeLocalGitOptions({
    cwd: worktreePath,
    ...(options.wslDistro ? { wslDistro: options.wslDistro } : {})
  })
  return Boolean(routed.wslDistro || wslDistroForCommand(worktreePath))
}

/** Read config once and reuse it while every stamped input is unchanged, so polls spawn nothing; null when unstampable. */
export async function readStampedGitConfig(
  worktreePath: string,
  options: GitRuntimeOptions,
  readOptions: { revalidateAgedByStat?: boolean } = {}
): Promise<StampedGitConfig | null> {
  if (runsGitInWsl(worktreePath, options)) {
    return null
  }
  if (
    hasRelocatingGitEnv() ||
    process.env.GIT_CONFIG_PARAMETERS ||
    Number(process.env.GIT_CONFIG_COUNT)
  ) {
    return null
  }
  const key = JSON.stringify([worktreePath, gitConfigEnvSignatureKey(), process.env.PATH])
  const cached = cachedConfigs.get(key)
  if (
    cached?.stamp &&
    (readOptions.revalidateAgedByStat ||
      performance.now() - cached.atMs < STAMPED_GIT_CONFIG_MAX_AGE_MS)
  ) {
    const [locations, stamp] = await Promise.all([
      readConfigLocations(worktreePath, options),
      readWorktreeConfigStamp(key, cached.config.files, cached.commonDir)
    ])
    if (!locations || !stamp) {
      return null
    }
    const unchanged =
      configFileKey(locations.gitDir) === configFileKey(cached.gitDir) &&
      configFileKey(locations.commonDir) === configFileKey(cached.commonDir) &&
      stamp.value === cached.stamp.value
    if (unchanged) {
      return cached.config
    }
  }
  // Shared by concurrent pollers, so one caller's abort must not cancel the others' read.
  const { signal: _signal, ...sharedOptions } = options
  const readKey = options.admissionTier === 'interactive' ? `interactive:${key}` : key
  return configReads.run(readKey, () => readConfig(worktreePath, sharedOptions, cached, key))
}

async function tryReuseSharedRepoConfig(
  key: string,
  locations: ConfigLocations,
  repoKey: string,
  worktreeConfigPath: string
): Promise<StampedGitConfig | null> {
  const shared = cachedRepoConfigs.get(repoKey)
  if (!shared || performance.now() - shared.atMs >= STAMPED_GIT_CONFIG_MAX_AGE_MS) {
    return null
  }
  const files = dedupeConfigFiles([...shared.sharedFiles, worktreeConfigPath])
  // Capture fullStamp before revalidating sharedStamp so a deletion during reuse cannot pin stale values.
  const fullStamp = await readConfigFilesStamp(key, files)
  if (!fullStamp) {
    return null
  }
  const [worktreeConfigStamp, sharedStamp] = await Promise.all([
    readConfigFilesStamp(key, [worktreeConfigPath]),
    readConfigFilesStamp(locations.commonDir, shared.sharedFiles)
  ])
  if (
    !worktreeConfigStamp ||
    worktreeConfigStamp.newestTimestampMs !== Number.NEGATIVE_INFINITY ||
    !sharedStamp ||
    sharedStamp.value !== shared.stamp.value
  ) {
    return null
  }
  const config = buildStampedGitConfig(shared.values, shared.diffTextconvDrivers, files, locations)
  cachedConfigs.set(key, {
    config,
    stamp: canProveUnchangedByStamp(fullStamp) ? fullStamp : null,
    gitDir: locations.gitDir,
    commonDir: locations.commonDir,
    atMs: shared.atMs
  })
  return config
}

async function readConfig(
  worktreePath: string,
  options: GitRuntimeOptions,
  cached: CachedConfig | undefined,
  key: string
): Promise<StampedGitConfig | null> {
  const locations = await readConfigLocations(worktreePath, options)
  if (!locations) {
    return null
  }
  const worktreeConfigPath = path.join(locations.gitDir, 'config.worktree')
  const allowRepoSharing = !hasRelativeConfigEnvOverride()
  const repoKey = JSON.stringify([
    repoConfigCacheKey(locations.commonDir),
    gitConfigEnvSignatureKey(),
    process.env.PATH
  ])
  if (allowRepoSharing) {
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      const reused = cachedRepoConfigs.has(repoKey)
        ? await tryReuseSharedRepoConfig(key, locations, repoKey, worktreeConfigPath)
        : null
      if (reused) {
        return reused
      }
      const inFlightRepoRead = attempt < 2 ? sharedRepoReads.get(repoKey) : undefined
      if (!inFlightRepoRead || options.admissionTier === 'interactive') {
        break
      }
      await waitBounded(inFlightRepoRead, SHARED_REPO_READ_WAIT_MS)
    }
  }
  const readPromise = readUncachedConfig(
    worktreePath,
    options,
    cached,
    locations,
    repoKey,
    worktreeConfigPath,
    allowRepoSharing,
    key
  )
  if (allowRepoSharing && !sharedRepoReads.has(repoKey)) {
    sharedRepoReads.set(repoKey, readPromise)
    void readPromise.finally(() => {
      if (sharedRepoReads.get(repoKey) === readPromise) {
        sharedRepoReads.delete(repoKey)
      }
    })
  }
  return readPromise
}

async function readUncachedConfig(
  worktreePath: string,
  options: GitRuntimeOptions,
  cached: CachedConfig | undefined,
  locations: ConfigLocations,
  repoKey: string,
  worktreeConfigPath: string,
  allowRepoSharing: boolean,
  key: string
): Promise<StampedGitConfig | null> {
  // Build candidates synchronously at read time so system configs discovered during prior awaits are always stamped.
  const candidates = buildConfigCandidates(
    locations.hostWorktreePath,
    locations.gitDir,
    locations.commonDir,
    getDiscoveredSystemConfigFiles()
  )
  // Stamp before reading, including inputs the last read named, so an edit during the read invalidates.
  const stampedFiles = dedupeConfigFiles([...candidates, ...(cached?.config.files ?? [])])
  const worktreeConfigKey = configFileKey(worktreeConfigPath)
  const sharedStampedFiles = stampedFiles.filter(
    (file) => configFileKey(file) !== worktreeConfigKey
  )
  const [stampBefore, worktreeConfigStamp, sharedStampBefore] = await Promise.all([
    readWorktreeConfigStamp(key, stampedFiles, locations.commonDir),
    readConfigFilesStamp(worktreePath, [worktreeConfigPath]),
    allowRepoSharing
      ? readConfigFilesStamp(locations.commonDir, sharedStampedFiles)
      : Promise.resolve(null)
  ])
  if (!stampBefore) {
    return null
  }
  let stdout: string
  try {
    stdout = (
      await gitExecFileAsync(
        ['config', '--list', '--show-origin', '-z'],
        gitReadOptionsForWorktree(worktreePath, options)
      )
    ).stdout
  } catch {
    return null
  }
  const {
    values,
    diffTextconvDrivers,
    inputFiles,
    originFiles,
    conditionalIncludeTargets,
    hasConditionalInclude,
    hasNonFileOrigin
  } = parseStampedGitConfigList(stdout, locations)
  recordDiscoveredSystemConfigFiles(candidates, originFiles, conditionalIncludeTargets, locations)
  const files = dedupeConfigFiles([...stampedFiles, ...inputFiles])
  const config = buildStampedGitConfig(values, diffTextconvDrivers, files, locations)
  const provable = files.length === stampedFiles.length && canProveUnchangedByStamp(stampBefore)
  const atMs = performance.now()
  cachedConfigs.set(key, {
    config,
    stamp: provable ? stampBefore : null,
    gitDir: locations.gitDir,
    commonDir: locations.commonDir,
    atMs
  })
  const worktreeConfigMissing =
    worktreeConfigStamp !== null &&
    worktreeConfigStamp.newestTimestampMs === Number.NEGATIVE_INFINITY
  const hasWorktreeConfigOrigin = Array.from(originFiles).some(
    (originFile) => configFileKey(originFile) === worktreeConfigKey
  )
  const hasWorktreeScopedInput =
    hasWorktreeConfigOrigin ||
    (configFileKey(locations.gitDir) !== configFileKey(locations.commonDir) &&
      inputFiles.some((file) => isWithinDirectory(file, locations.gitDir)))
  if (
    allowRepoSharing &&
    provable &&
    worktreeConfigMissing &&
    !hasConditionalInclude &&
    !hasNonFileOrigin &&
    !hasWorktreeScopedInput &&
    sharedStampBefore !== null &&
    canProveUnchangedByStamp(sharedStampBefore)
  ) {
    cachedRepoConfigs.set(repoKey, {
      values,
      diffTextconvDrivers,
      sharedFiles: sharedStampedFiles,
      stamp: sharedStampBefore,
      atMs
    })
  }
  return config
}
