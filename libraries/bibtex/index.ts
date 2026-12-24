export {
  addBibtexEntries,
  computeBibtexAppend,
  editBibtexEntry,
  deleteBibtexEntries,
  findBibtexEntriesInContent,
} from './lib/bibtex-manager.ts'
export { scanBibtexEntries } from './lib/bibtex-scanner.ts'
export type { BibtexEntryRange } from './lib/bibtex-scanner.ts'
export { DuplicateCitationKeyError } from './lib/errors.ts'
