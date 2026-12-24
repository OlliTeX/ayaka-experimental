import fs from 'node:fs'
import fsExtra from 'fs-extra'
import logger from '@overleaf/logger'
import os from 'node:os'
import path from 'node:path'

/**
 * Create a temporary directory before executing a function and cleaning up
 * after.
 *
 * @param prefix - prefix for the temporary directory name
 * @param fn - async function to call
 */
async function withTmpDir(
  prefix: string,
  fn: (tmpDir: string) => Promise<void>
): Promise<void> {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix))
  try {
    await fn(tmpDir)
  } finally {
    fsExtra.remove(tmpDir).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') {
        logger.error({ err }, 'failed to delete temporary file')
      }
    })
  }
}

export default withTmpDir
