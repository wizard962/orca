import {
  logStartupMilestone,
  isStartupDiagnosticsEnabled
} from '../../../startup/diagnostics/startup-diagnostics'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { publishProfileStateDatabase } from '../database/profile-state-database-publication'
import { ensureProfileStateAuthorityMarker } from '../database/profile-state-authority-marker'
import type { ProfileStateAuthorityInitialState } from '../../loading-store/profile-writing/profile-state-authority'
import { openProfileStateDatabase } from '../database/profile-state-database'
import { isSqliteAvailable as isProfileStateSqliteAvailable } from '../../../sqlite/sync-database'
import { isNonCorruptProfileStateOpenError } from '../database/profile-state-database-errors'
import { ProfileStateSqliteAuthority } from '../profile-state-sqlite-authority'
import { ProfileStateDocumentCorruptionError } from '../documents/profile-state-document-validation'
import {
  planProfileStateSectionRepair,
  type ProfileStateRepairSection
} from '../recovery/profile-state-section-repair'
import { migrateProfileStateToSqlite } from './profile-state-migration'
import { prepareLegacyProfileState } from '../legacy-json/profile-state-legacy-import'
import {
  assertProfileStateCanInitialize,
  ProfileStateAuthorityBootstrapError,
  ProfileStateRecoveryRequiredError
} from '../recovery/profile-state-recovery-required'

import {
  classifyProfileStateStorage,
  profileStateDatabaseFiles,
  type ProfileStateStorageClassification
} from '../database/profile-state-storage-classification'

export type ProfileStateAuthorityBootstrapResult = {
  classification: ProfileStateStorageClassification
  migrated: boolean
} & (
  | {
      authority: ProfileStateSqliteAuthority
      initialState: ProfileStateAuthorityInitialState<ProfileStateSqliteAuthority>
    }
  | { authority: undefined; initialState?: never }
)

export type ProfileStateAuthorityBootstrapOptions = {
  userDataPath?: string
  dataFile: string
  databaseFile: string
  profileId: string
  /** Admit empty profiles before their first Store write. */
  allowEmptyProfileState?: boolean
  /** Skip main-thread quick_check only when a worker gates publication on its own check. */
  verifyBootstrapReadIntegrity?: boolean
}

export function bootstrapProfileStateAuthority(
  options: ProfileStateAuthorityBootstrapOptions
): ProfileStateAuthorityBootstrapResult {
  const classification = classifyProfileStateStorage(options.dataFile, options.databaseFile)
  if (classification === 'neither' && options.allowEmptyProfileState !== true) {
    return { classification, authority: undefined, migrated: false }
  }
  if (!isProfileStateSqliteAvailable()) {
    if (classification === 'neither' || classification === 'json-only') {
      return { classification, authority: undefined, migrated: false }
    }
    throw new ProfileStateAuthorityBootstrapError(
      'SQLite profile state is present but this runtime cannot validate it'
    )
  }
  if (classification === 'json-only' || classification === 'neither') {
    assertProfileStateCanInitialize(options)
  }
  if (classification === 'neither') {
    mkdirSync(dirname(options.databaseFile), { recursive: true })
    createEmptyProfileStateDatabase(options)
  } else if (classification === 'sqlite-only' && !existsSync(options.databaseFile)) {
    throw new ProfileStateAuthorityBootstrapError(
      'SQLite profile state has an orphaned database sidecar'
    )
  }

  let authority: ProfileStateSqliteAuthority | undefined
  try {
    const started = performance.now()
    let legacyJson: string | undefined
    if (classification === 'json-only' || classification === 'both') {
      const encoding = isStartupDiagnosticsEnabled() ? null : 'utf8'
      const contents = readFileSync(options.dataFile, { encoding })
      legacyJson = typeof contents === 'string' ? contents : decodeLegacyJson(contents, started)
      if (classification === 'json-only') {
        return migrateJsonOnlyProfile(options, legacyJson)
      }
    }
    authority = new ProfileStateSqliteAuthority(options.databaseFile, options.profileId, {
      verifyBootstrapReadIntegrity: options.verifyBootstrapReadIntegrity
    })
    const initialState =
      legacyJson === undefined
        ? authority.readInitialState()
        : authority.readAcceptedState(legacyJson)
    logStartupMilestone('persistence-authority-read-done', {
      durationMs: performance.now() - started
    })
    if (initialState === undefined) {
      throw new ProfileStateAuthorityBootstrapError(
        'Profile state has both JSON and SQLite storage without a matching acceptance marker',
        'diverged-json'
      )
    }
    if (options.verifyBootstrapReadIntegrity !== false) {
      ensureProfileStateAuthorityMarker(options.databaseFile)
    }
    return { classification, authority, initialState, migrated: false }
  } catch (error) {
    authority?.close()
    if (
      classification === 'json-only' ||
      error instanceof ProfileStateAuthorityBootstrapError ||
      isNonCorruptProfileStateOpenError(error)
    ) {
      throw error
    }
    throw new ProfileStateRecoveryRequiredError(
      options,
      error,
      error instanceof ProfileStateDocumentCorruptionError
        ? findRepairableSections(options)
        : undefined
    )
  }
}

/** Diagnostic failure retains whole-file recovery guidance. */
function findRepairableSections(
  options: ProfileStateAuthorityBootstrapOptions
): readonly ProfileStateRepairSection[] | undefined {
  try {
    return planProfileStateSectionRepair(options)?.sections
  } catch (error) {
    console.warn('[profile-state] Could not tell which profile sections are damaged:', error)
    return undefined
  }
}

function createEmptyProfileStateDatabase({
  dataFile,
  databaseFile,
  profileId
}: ProfileStateAuthorityBootstrapOptions): void {
  const temporaryDatabaseFile = `${databaseFile}.empty.${process.pid}.${randomUUID()}.tmp`
  let published = false
  try {
    const opened = openProfileStateDatabase(temporaryDatabaseFile, profileId)
    opened.db.close()
    if (classifyProfileStateStorage(dataFile, databaseFile) !== 'neither') {
      throw new ProfileStateAuthorityBootstrapError(
        'Profile state storage changed while creating an empty database'
      )
    }
    assertProfileStateCanInitialize({ dataFile, databaseFile, profileId })
    if (!publishProfileStateDatabase(temporaryDatabaseFile, databaseFile)) {
      throw new ProfileStateAuthorityBootstrapError(
        'Profile state storage changed while creating an empty database'
      )
    }
    published = true
  } finally {
    if (!published) {
      for (const path of profileStateDatabaseFiles(temporaryDatabaseFile)) {
        rmSync(path, { force: true })
      }
    }
  }
}

function decodeLegacyJson(bytes: Buffer, started: number): string {
  const read = performance.now()
  const json = bytes.toString('utf8')
  logStartupMilestone('persistence-read-done', {
    bytes: bytes.length,
    durationMs: read - started,
    decodeMs: performance.now() - read
  })
  return json
}

function migrateJsonOnlyProfile(
  options: ProfileStateAuthorityBootstrapOptions,
  rawJson: string
): ProfileStateAuthorityBootstrapResult {
  const { prepared, unboundPaneAliases } = prepareLegacyProfileState(options.dataFile, rawJson)
  const migrated = migrateProfileStateToSqlite({
    ...options,
    expectedLegacyJson: rawJson,
    serializedState: prepared.json
  })
  prepared.commit()
  return {
    classification: 'json-only',
    ...migrated,
    initialState: { ...migrated.initialState, unboundPaneAliases },
    migrated: true
  }
}
