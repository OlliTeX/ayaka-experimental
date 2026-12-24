import DMP from './diff_match_patch.ts'
import type { Diff } from './diff_match_patch.ts'

const dmp = new DMP()

// Do not attempt to produce a diff for more than 100ms
dmp.Diff_Timeout = 0.1

/**
 * Shared, so a diff computed on a worker thread is the same as one computed
 * inline.
 */
function computeDiffs(before: string, after: string): Diff[] {
  const diffs = dmp.diff_main(before, after)
  dmp.diff_cleanupSemantic(diffs)
  return diffs
}

export { computeDiffs }
