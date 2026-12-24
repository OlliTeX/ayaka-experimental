import OError from '@overleaf/o-error'
import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'
import { debugConsole } from '@/utils/debugging'

/**
 * The version of what offline mode keeps on the device: its database, which opens at
 * it, and its keys in sessionStorage. Bumped where code on another branch would
 * misread what this stores, so that local test projects keep working across a switch
 * between branches. Stored data is not migrated: what another version stored is
 * discarded, once the developer agrees. See
 * developer-manual/development/code/offline-mode.md, and for coding agents
 * .agents/skills/offline-mode/SKILL.md.
 */
export const OFFLINE_MODE_STORAGE_VERSION = 9

/** Asked before discarding what another version stored, in the database or here. */
export const DISCARD_ANOTHER_VERSION =
  'Offline mode stores data differently now, and cannot read what this browser kept for this project, unsent work included. OK discards it. Cancel keeps it, and the editor does not open.'

/** The developer kept what another version stored, which this code can neither read nor write over. */
export class AnotherVersionKeptError extends OError {}

/** sessionStorage would not record the version, so what the editor wrote there next would be taken for another version's, and discarded, on the next load. */
export class VersionNotRecordedError extends OError {}

/** What every key offline mode keeps in sessionStorage starts with. */
const PREFIX = 'offline-mode.'
/** Outside the prefix, so that what the prefix holds is all data. */
const VERSION_KEY = 'offline-mode-version'

function keysUnder(prefix: string): string[] {
  const keys = []
  for (let i = 0; i < window.sessionStorage.length; i++) {
    const key = window.sessionStorage.key(i)
    if (key?.startsWith(prefix)) keys.push(key)
  }
  return keys
}

function removeKeysUnder(prefix: string) {
  for (const key of keysUnder(prefix)) window.sessionStorage.removeItem(key)
}

/**
 * Discard every key under the prefix unless this version stored them, once the
 * developer agrees. Run before anything reads one. Throws where sessionStorage cannot
 * be read, as the editor does not open on what it cannot check.
 *
 * @throws {AnotherVersionKeptError} when the developer keeps them
 * @throws {VersionNotRecordedError} where sessionStorage will not record the version
 */
export function discardAnotherVersion() {
  if (!fileTreeIsInHistory()) return
  const recorded = window.sessionStorage.getItem(VERSION_KEY)
  if (recorded === String(OFFLINE_MODE_STORAGE_VERSION)) return
  if (
    keysUnder(PREFIX).length > 0 &&
    !window.confirm(DISCARD_ANOTHER_VERSION)
  ) {
    throw new AnotherVersionKeptError(
      'offline mode data of another version kept'
    )
  }
  removeKeysUnder(PREFIX)
  try {
    window.sessionStorage.setItem(
      VERSION_KEY,
      String(OFFLINE_MODE_STORAGE_VERSION)
    )
  } catch (err) {
    throw new VersionNotRecordedError(
      'sessionStorage refused the version',
      {},
      err
    )
  }
}

/** About three times the stored record of a small change. */
const PROBE_SIZE = 2_048
const PROBE_KEY = `${PREFIX}probe`

/**
 * Whether sessionStorage takes what the tab's own session would keep there: a write the
 * size of a small change's record, removed at once. Below stage 11 nothing is written,
 * so it takes everything.
 */
export function tabStorageTakesWork(): boolean {
  if (!fileTreeIsInHistory()) return true
  try {
    window.sessionStorage.setItem(PROBE_KEY, 'x'.repeat(PROBE_SIZE))
    window.sessionStorage.removeItem(PROBE_KEY)
    return true
  } catch (err) {
    debugConsole.error(err)
    return false
  }
}

/**
 * The keys under `offline-mode.` as the editor reads and writes them: below stage 11,
 * nothing. A failure is the caller's to handle, so that a key that cannot be read is
 * not taken for one that holds nothing.
 */
export const offlineModeSessionStorage = {
  /** Null when nothing is stored. */
  getItem(key: string): unknown {
    if (!fileTreeIsInHistory()) return null
    const value = window.sessionStorage.getItem(key)
    return value === null ? null : JSON.parse(value)
  },

  setItem(key: string, value: unknown) {
    if (!fileTreeIsInHistory()) return
    window.sessionStorage.setItem(key, JSON.stringify(value))
  },

  removeItem(key: string) {
    if (!fileTreeIsInHistory()) return
    window.sessionStorage.removeItem(key)
  },
}

/**
 * The keys under `offline-mode.` as logout checks and clears them: on a page of any
 * stage, as an earlier editor in this tab may have left them.
 */
export const offlineModeSessionStorageAtLogout = {
  hasAnyWithPrefix(prefix: string): boolean {
    return keysUnder(prefix).length > 0
  },

  removeByPrefix(prefix: string) {
    removeKeysUnder(prefix)
  },

  removeItem(key: string) {
    window.sessionStorage.removeItem(key)
  },
}
