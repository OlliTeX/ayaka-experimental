import { expect, describe, it } from 'vitest'
import { Chunk, File, Operation, TextOperation } from '../../index.ts'

describe('Chunk', function () {
  describe('getPathnamesChangedSince', function () {
    /** A chunk whose changes each carry the given operations, in order. */
    function chunkOf(
      startVersion: number,
      ...operationsPerChange: Operation[][]
    ) {
      return Chunk.fromRaw({
        history: {
          snapshot: { files: {} },
          changes: operationsPerChange.map(operations => ({
            operations: operations.map(operation => operation.toRaw()),
            timestamp: '2026-09-01T12:03:53.035Z',
            authors: [null],
          })),
        },
        startVersion,
      })
    }

    const addA = Operation.addFile('a.txt', File.fromString(''))
    const editB = Operation.editFile('b.txt', new TextOperation())
    const moveC = Operation.moveFile('c.txt', 'd.txt')
    const removeE = Operation.removeFile('e.txt')

    it('reads only the changes after the given version', function () {
      const chunk = chunkOf(5, [addA], [editB])

      expect(chunk.getPathnamesChangedSince(5)).to.deep.equal(
        new Set(['a.txt', 'b.txt'])
      )
      expect(chunk.getPathnamesChangedSince(6)).to.deep.equal(
        new Set(['b.txt'])
      )
      expect(chunk.getPathnamesChangedSince(7)).to.deep.equal(new Set())
    })

    it('reports both ends of a rename, and only the source of a removal', function () {
      const chunk = chunkOf(0, [moveC, removeE])

      expect(chunk.getPathnamesChangedSince(0)).to.deep.equal(
        new Set(['c.txt', 'd.txt', 'e.txt'])
      )
    })

    it('rejects a version the chunk does not cover', function () {
      const chunk = chunkOf(5, [addA])

      expect(() => chunk.getPathnamesChangedSince(4)).to.throw(
        'version is outside the chunk'
      )
      expect(() => chunk.getPathnamesChangedSince(7)).to.throw(
        'version is outside the chunk'
      )
    })
  })
})
