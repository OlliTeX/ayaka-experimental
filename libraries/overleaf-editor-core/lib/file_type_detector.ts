/**
 * Classifying a file on a disk. The rules themselves, and everything that works
 * from bytes already in hand, are in lib/file_type.ts.
 *
 * This module is Node-only: it reads files. It must never be reachable from
 * index.js, because editor-core is bundled for the browser. Consumers deep
 * import it, which the package exports allow:
 *
 *     import { detectFile } from '@overleaf/editor-core/lib/file_type_detector.js'
 */

import fs from 'node:fs'
import {
  detectBuffer,
  isTextFilename,
  needsContent,
  type DetectedType,
  type ExistingType,
  type FileTypeConfig,
} from './file_type.ts'

export type { DetectedType, ExistingType, FileTypeConfig }

async function detectFile(
  pathname: string,
  localPath: string,
  existingType: ExistingType,
  config: FileTypeConfig
): Promise<DetectedType> {
  // The name can decide on its own, before the file is even stat'ed.
  if (!needsContent(pathname, null, existingType, config)) {
    return { kind: 'binary' }
  }

  const stat = await fs.promises.stat(localPath)
  if (!needsContent(pathname, stat.size, existingType, config)) {
    return { kind: 'binary' }
  }

  return detectBuffer(
    await fs.promises.readFile(localPath),
    { pathname, existingType },
    config
  )
}

export { needsContent, detectBuffer, detectFile, isTextFilename }
