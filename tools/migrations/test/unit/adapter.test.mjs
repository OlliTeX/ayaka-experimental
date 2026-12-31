import Path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const execFileAsync = promisify(execFile)

const MIGRATIONS_DIR = Path.resolve(import.meta.dirname, '../..')
const FIXTURE = Path.join(
  MIGRATIONS_DIR,
  'test',
  'fixtures',
  'reportMigrationTags.mjs'
)

// The adapter opens a Mongo connection when imported, so the tags are read in a subprocess that exits as soon as it has them.
async function readMigrationTags(name) {
  const { stdout } = await execFileAsync(process.execPath, [FIXTURE, name], {
    cwd: MIGRATIONS_DIR,
  })
  // @overleaf/settings logs to stdout when it loads, so the tags are on the last line.
  return JSON.parse(stdout.trim().split('\n').pop())
}

describe('Adapter', function () {
  describe('_getMigrationTags', function () {
    it('reads the tags a migration declares', async function () {
      expect(
        await readMigrationTags('20190720165251_create_migrations')
      ).toEqual(['server-ce', 'server-pro', 'saas'])
    })

    it('reads no tags for a migration that is recorded as executed but no longer on disk', async function () {
      expect(await readMigrationTags('20190730093801_script_example')).toEqual(
        []
      )
    })
  })
})
