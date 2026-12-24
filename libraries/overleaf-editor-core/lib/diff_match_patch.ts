// diff-match-patch ships no declarations. This file is also read as part of the
// programs of the packages that import this library, some of which declare the
// module and some of which do not, so the error is ignored rather than expected.
// @ts-ignore
import DiffMatchPatchUntyped from 'diff-match-patch'

/** An operation (1 for an insert, -1 for a removal, 0 for neither) and its text. */
export type Diff = [number, string]

type DiffMatchPatchInstance = {
  /** Seconds to spend on a diff before settling for a coarser one. */
  Diff_Timeout: number
  diff_main(before: string, after: string): Diff[]
  diff_cleanupSemantic(diffs: Diff[]): void
}

const DiffMatchPatch: new () => DiffMatchPatchInstance = DiffMatchPatchUntyped

export default DiffMatchPatch
