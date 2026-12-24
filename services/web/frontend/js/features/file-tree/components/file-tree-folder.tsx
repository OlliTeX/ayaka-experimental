import { useCallback, useEffect } from 'react'
import classNames from 'classnames'

import {
  useFileTreeSelectable,
  useSelectableEntity,
} from '../contexts/file-tree-selectable'
import { useDroppable } from '../contexts/file-tree-draggable'

import FileTreeItemInner from './file-tree-item/file-tree-item-inner'
import FileTreeFolderList from './file-tree-folder-list'
import usePersistedState from '../../../shared/hooks/use-persisted-state'
import { Folder } from '../../../../../types/folder'
import { Doc } from '../../../../../types/doc'
import { FileRef } from '../../../../../types/file-ref'
import FileTreeFolderIcons from './file-tree-folder-icons'

function FileTreeFolder({
  name,
  id,
  folders,
  docs,
  files,
}: {
  name: string
  id: string
  folders: Folder[]
  docs: Doc[]
  files: FileRef[]
}) {
  const { isSelected, props: selectableEntityProps } = useSelectableEntity(
    id,
    'folder'
  )
  const { onClick, onKeyPress, ...restSelectableProps } = selectableEntityProps

  const { selectedEntityParentIds } = useFileTreeSelectable()

  const [expanded, setExpanded] = usePersistedState(
    `folder.${id}.expanded`,
    false
  )

  useEffect(() => {
    if (selectedEntityParentIds.has(id)) {
      setExpanded(true)
    }
  }, [id, selectedEntityParentIds, setExpanded])

  const handleExpandCollapseClick = useCallback(() => {
    setExpanded(expanded => !expanded)
  }, [setExpanded])

  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLLIElement>) => {
      handleExpandCollapseClick()
      onClick(event)
    },
    [handleExpandCollapseClick, onClick]
  )

  const handleKeyPress = useCallback(
    (event: React.KeyboardEvent<HTMLLIElement>) => {
      // ignore keys from the buttons inside, such as the action menu
      if (
        event.target === event.currentTarget &&
        (event.key === 'Enter' || event.key === ' ')
      ) {
        event.preventDefault()
        handleExpandCollapseClick()
      }
      onKeyPress(event)
    },
    [handleExpandCollapseClick, onKeyPress]
  )

  const { isOver: isOverRoot, dropRef: dropRefRoot } = useDroppable(id)
  const { isOver: isOverList, dropRef: dropRefList } = useDroppable(id)

  return (
    <>
      <li
        // eslint-disable-next-line jsx-a11y/role-has-required-aria-props
        role="treeitem"
        // aria-selected is provided in restSelectableProps
        {...restSelectableProps}
        aria-expanded={expanded}
        aria-label={name}
        tabIndex={0}
        onClick={handleClick}
        onKeyPress={handleKeyPress}
        ref={dropRefRoot}
        className={classNames(restSelectableProps.className, {
          'dnd-droppable-hover': isOverRoot || isOverList,
        })}
        translate="no"
      >
        <FileTreeItemInner
          id={id}
          name={name}
          type="folder"
          isSelected={isSelected}
          icons={<FileTreeFolderIcons expanded={expanded} />}
        />
      </li>
      {expanded ? (
        <FileTreeFolderList
          folders={folders}
          docs={docs}
          files={files}
          dropRef={dropRefList}
        />
      ) : null}
    </>
  )
}

export default FileTreeFolder
