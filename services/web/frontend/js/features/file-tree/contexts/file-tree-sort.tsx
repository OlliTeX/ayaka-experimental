import {
  createContext,
  FC,
  PropsWithChildren,
  useContext,
  useMemo,
} from 'react'
import usePersistedState from '@/shared/hooks/use-persisted-state'
import {
  FileTreeSortDirection,
  FileTreeSortField,
  getFileComparator,
} from '../util/file-sort'

type FileTreeSortContextValue = {
  sortField: FileTreeSortField
  sortDirection: FileTreeSortDirection
  setSort: (field: FileTreeSortField, direction: FileTreeSortDirection) => void
  compareFiles: (a: { name: string }, b: { name: string }) => number
}

const FileTreeSortContext = createContext<FileTreeSortContextValue | undefined>(
  undefined
)

export const FileTreeSortProvider: FC<PropsWithChildren> = ({ children }) => {
  // The sort order is a display preference, so it is kept in local storage for
  // this user alone rather than shared with the other people in the project.
  const [{ sortField, sortDirection }, setSortState] = usePersistedState<{
    sortField: FileTreeSortField
    sortDirection: FileTreeSortDirection
  }>('file-tree.sort', { sortField: 'name', sortDirection: 'asc' })

  const value = useMemo(
    () => ({
      sortField,
      sortDirection,
      setSort: (field: FileTreeSortField, direction: FileTreeSortDirection) =>
        setSortState({ sortField: field, sortDirection: direction }),
      compareFiles: getFileComparator(sortField, sortDirection),
    }),
    [sortField, sortDirection, setSortState]
  )

  return (
    <FileTreeSortContext.Provider value={value}>
      {children}
    </FileTreeSortContext.Provider>
  )
}

export function useFileTreeSort() {
  const context = useContext(FileTreeSortContext)

  if (!context) {
    throw new Error(
      'useFileTreeSort is only available inside FileTreeSortProvider'
    )
  }

  return context
}
