import { Entity } from '../../file-tree/hooks/use-project-entities'
import { OutputEntity } from '../../file-tree/hooks/use-project-output-files'

export type FileOrDirectory = {
  name: string
  id: string
  type: 'file' | 'doc' | 'folder'
  children?: FileOrDirectory[]
}

export type File = {
  path: string
  name: string
  id: string
}

/**
 * The name the root folder carries in this model of the file tree.
 *
 * The root is a folder like any other here, and its name is what marks it as the root:
 * it is the prefix the paths below it hang off rather than a folder of its own, and it
 * is offered as "no folder" wherever one is picked. The name is the mongo file tree's,
 * where the root folder is a real entity called this; a tree built from history has no
 * name for it, so `useCurrentProjectFolders` gives it this one.
 */
export const ROOT_FOLDER_NAME = 'rootFolder'

function filterByType(type: 'file' | 'doc' | 'folder') {
  return (
    tree: FileOrDirectory,
    path = '',
    list: undefined | File[] = undefined
  ) => {
    if (!tree) {
      return list
    }
    if (list === undefined) {
      list = []
    }
    const isRootFolder = tree.name === ROOT_FOLDER_NAME && path === ''
    if (tree.children) {
      for (const child of tree.children) {
        filterByType(type)(
          child,
          `${isRootFolder ? '' : `${path ? path + '/' : path}${tree.name}/`}`,
          list
        )
      }
    }
    if (tree.type === type) {
      list.push({ path, id: tree.id, name: tree.name })
    }
    return list
  }
}

export const filterFiles = filterByType('file')
export const filterFolders = filterByType('folder')

const IMAGE_FILE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'pdf', 'eps', 'svg']

// File extensions handled by the markdown visual editor.
export const MARKDOWN_FILE_EXTENSIONS = ['md', 'markdown']

export const getFileExtension = (filename: string): string | null => {
  const parts = filename.split('.')
  if (parts.length < 2) {
    return null
  }
  return parts[parts.length - 1].toLowerCase()
}

export const hasImageExtension = (filename: string) => {
  const extension = getFileExtension(filename)
  return extension !== null && IMAGE_FILE_EXTENSIONS.includes(extension)
}

export const isSvgFile = (filename: string): boolean => {
  return getFileExtension(filename) === 'svg'
}

export const isMarkdownFile = (filename: string): boolean => {
  const extension = getFileExtension(filename)
  return extension !== null && MARKDOWN_FILE_EXTENSIONS.includes(extension)
}

export function isImageFile(file: File) {
  return hasImageExtension(file.name)
}

export function isImageEntity(file: Entity | OutputEntity) {
  return hasImageExtension(file.path)
}
