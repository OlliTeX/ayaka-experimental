import { fileCollator } from './file-collator'

export type FileTreeSortField = 'name' | 'file_type'
export type FileTreeSortDirection = 'asc' | 'desc'

type Named = { name: string }

export const compareByName = (a: Named, b: Named) =>
  fileCollator.compare(a.name, b.name)

// Extension is whatever follows the last dot; dotfiles (".gitignore") and
// names without a dot have no extension.
function extension(name: string) {
  const index = name.lastIndexOf('.')
  return index > 0 ? name.slice(index + 1) : ''
}

const compareByFileType = (a: Named, b: Named) =>
  fileCollator.compare(extension(a.name), extension(b.name)) ||
  compareByName(a, b)

const reversed = (compare: (a: Named, b: Named) => number) => {
  return (a: Named, b: Named) => compare(b, a)
}

// Folders are always sorted by name (A-Z); only docs and files respect the sort order.
export const getFileComparator = (
  field: FileTreeSortField,
  direction: FileTreeSortDirection
) => {
  const compare = field === 'file_type' ? compareByFileType : compareByName
  return direction === 'desc' ? reversed(compare) : compare
}
