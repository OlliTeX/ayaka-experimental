import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { expect, describe, it } from 'vitest'

const execFileAsync = promisify(execFile)

const LIB = new URL('../../lib/', import.meta.url).href

/**
 * Run a module in a fresh process, so that nothing else has been loaded
 * before the modules it imports.
 */
async function runAlone(source: string): Promise<string> {
  const { stdout } = await execFileAsync(
    process.execPath,
    ['--input-type=module', '-e', source],
    { env: process.env }
  )
  return stdout.trim()
}

// Base classes that make their subclasses, and a check that each can make all
// of them. A subclass extends its base class, so the base cannot load them
// itself; whichever of the modules is loaded first has to get them wired in.
const FAMILIES = [
  {
    base: 'file_data/file_data.ts',
    check: `
      const blob = new (await import('${LIB}blob.ts')).default('a'.repeat(40), 3, 3)
      console.log([
        Base.createHollow(1, 1),
        Base.createHollow(1),
        Base.createLazyFromBlobs(blob),
        Base.fromRaw({ hash: 'a'.repeat(40) }),
        Base.fromRaw({ content: 'foo' }),
      ].map(fileData => fileData.constructor.name).join(','))
    `,
    expected:
      'HollowStringFileData,HollowBinaryFileData,LazyStringFileData,HashFileData,StringFileData',
    members: [
      'file_data/index.ts',
      'file_data/internal.ts',
      'file_data/binary_file_data.ts',
      'file_data/hash_file_data.ts',
      'file_data/hollow_binary_file_data.ts',
      'file_data/hollow_string_file_data.ts',
      'file_data/lazy_string_file_data.ts',
      'file_data/string_file_data.ts',
    ],
  },
  {
    base: 'operation/operation.ts',
    check: `
      console.log([
        Base.NO_OP,
        Base.fromRaw({ pathname: 'a', newPathname: 'b' }),
        Base.fromRaw({ pathname: 'a', metadata: {} }),
        Base.removeFile('a'),
      ].map(operation => operation.constructor.name).join(','))
    `,
    expected:
      'NoOperation,MoveFileOperation,SetFileMetadataOperation,MoveFileOperation',
    members: [
      'operation/index.ts',
      'operation/internal.ts',
      'operation/add_file_operation.ts',
      'operation/edit_file_operation.ts',
      'operation/move_file_operation.ts',
      'operation/no_operation.ts',
      'operation/set_file_metadata_operation.ts',
    ],
  },
  {
    base: 'origin/origin.ts',
    check: `
      console.log([
        Base.fromRaw({ kind: 'restore', version: 1, timestamp: '2020-01-01T00:00:00.000Z' }),
        Base.fromRaw({ kind: 'file-restore', version: 1, path: 'a', timestamp: '2020-01-01T00:00:00.000Z' }),
        Base.fromRaw({ kind: 'project-restore', version: 1, timestamp: '2020-01-01T00:00:00.000Z' }),
      ].map(origin => origin.constructor.name).join(','))
    `,
    expected: 'RestoreOrigin,RestoreFileOrigin,RestoreProjectOrigin',
    members: [
      'origin/index.ts',
      'origin/internal.ts',
      'origin/restore_file_origin.ts',
      'origin/restore_origin.ts',
      'origin/restore_project_origin.ts',
    ],
  },
]

describe('loading a module on its own', function () {
  for (const { base, check, expected, members } of FAMILIES) {
    for (const member of members) {
      it(`${member} wires up the subclasses of ${base}`, async function () {
        const output = await runAlone(`
          await import('${LIB}${member}')
          const Base = (await import('${LIB}${base}')).default
          ${check}
        `)
        expect(output).to.equal(expected)
      })
    }
  }
}, 20_000)
