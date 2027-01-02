import Path from 'node:path'
import fs from 'node:fs'
import { callbackifyMultiResult } from '@overleaf/promise-utils'

const ASYNC_ANSWER_FILE = 'overleaf.async.json'
const ASYNC_MARKER_FILE = 'overleaf.async.first'

async function walkFolder(compileDir, d, files, allEntries) {
  const dirents = await fs.promises.readdir(Path.join(compileDir, d), {
    withFileTypes: true,
  })
  for (const dirent of dirents) {
    const p = Path.join(d, dirent.name)
    if (dirent.isDirectory()) {
      await walkFolder(compileDir, p, files, allEntries)
      allEntries.push(p + '/')
    } else if (dirent.isFile()) {
      files.push(p)
      allEntries.push(p)
    } else {
      allEntries.push(p)
    }
  }
}

async function findOutputFiles(resources, directory) {
  const files = []
  const allEntries = []
  await walkFolder(directory, '', files, allEntries)

  const incomingResources = new Set(resources.map(resource => resource.path))

  const outputFiles = []
  for (const path of files) {
    if (incomingResources.has(path)) continue
    if (path === '.project-sync-state') continue
    // a LaTeX run must not forge the answer of an async compile or its marker
    if (path === ASYNC_ANSWER_FILE || path === ASYNC_MARKER_FILE) continue
    outputFiles.push({
      path,
      type: Path.extname(path).replace(/^\./, '') || undefined,
    })
  }
  return {
    outputFiles,
    allEntries,
  }
}

export default {
  ASYNC_ANSWER_FILE,
  ASYNC_MARKER_FILE,
  findOutputFiles: callbackifyMultiResult(findOutputFiles, [
    'outputFiles',
    'allEntries',
  ]),
  promises: {
    findOutputFiles,
  },
}
