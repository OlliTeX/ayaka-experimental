import { expect, describe, it } from 'vitest'
import {
  blobHashFromBytes,
  jsonByteLength,
  nextChangeLength,
  prepareUpload,
  replaceFileOperations,
} from '../../lib/upload.ts'
import { blobHashFromBuffer, blobHashFromString } from '../../lib/blob_utils.ts'
import { uploadOperations } from '../../lib/build_set_content_operations.ts'
import EditFileOperation from '../../lib/operation/edit_file_operation.ts'
import Blob from '../../lib/blob.ts'
import File from '../../lib/file.ts'
import AddFileOperation from '../../lib/operation/add_file_operation.ts'
import MoveFileOperation from '../../lib/operation/move_file_operation.ts'
import Operation from '../../lib/operation/index.ts'
import TextOperation from '../../lib/operation/text_operation.ts'
import SetFileMetadataOperation from '../../lib/operation/set_file_metadata_operation.ts'
import { DEFAULT_TEXT_EXTENSIONS } from '../../lib/text_file_defaults.ts'
import { isDocumentMetadata } from '../../lib/file_metadata.ts'

const CONFIG = {
  textExtensions: DEFAULT_TEXT_EXTENSIONS,
  editableFilenames: [],
  maxDocLength: 2 * 1024 * 1024,
}
const TS = new Date('2026-11-11T00:00:00.000Z')

function bytesOf(text: string) {
  return new TextEncoder().encode(text)
}

describe('upload', function () {
  describe('blobHashFromBytes', function () {
    it('hashes as history does', async function () {
      const bytes = Uint8Array.from([0x00, 0xff, 0x10, 0x80, 0x7f])
      expect(await blobHashFromBytes(bytes)).to.equal(
        blobHashFromBuffer(Buffer.from(bytes))
      )
    })

    it('hashes nothing as the empty blob', async function () {
      expect(await blobHashFromBytes(new Uint8Array())).to.equal(
        Blob.EMPTY_HASH
      )
    })
  })

  describe('prepareUpload', function () {
    it('keeps a binary file as it is', async function () {
      const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])
      const upload = await prepareUpload(
        bytes,
        { pathname: 'figure.png' },
        CONFIG
      )
      expect(upload.blob.getHash()).to.equal(
        blobHashFromBuffer(Buffer.from(bytes))
      )
      expect(upload.blob.getStringLength()).to.be.undefined
      expect(upload.rangesBlob).to.be.undefined
      expect(upload.contents).to.deep.equal([{ blob: upload.blob, bytes }])
    })

    it('keeps the string length of a file that is text, though not a doc', async function () {
      const upload = await prepareUpload(
        bytesOf('a,b\n1,2\n'),
        { pathname: 'data.xyz' },
        CONFIG
      )
      expect(upload.blob.getStringLength()).to.equal(8)
      expect(upload.rangesBlob).to.be.undefined
    })

    it('stores a doc with normalised line endings', async function () {
      const upload = await prepareUpload(
        bytesOf('a\r\nb\rc\n'),
        { pathname: 'main.tex' },
        CONFIG
      )
      expect(upload.blob.getHash()).to.equal(blobHashFromString('a\nb\nc\n'))
      expect(upload.blob.getStringLength()).to.equal(6)
      expect(
        upload.contents.map(c => new TextDecoder().decode(c.bytes))
      ).to.deep.equal(['a\nb\nc\n'])
    })

    it('decodes a latin1 doc as an upload does', async function () {
      const upload = await prepareUpload(
        Uint8Array.from([0x63, 0x61, 0x66, 0xe9]),
        { pathname: 'main.tex' },
        CONFIG
      )
      expect(upload.blob.getHash()).to.equal(blobHashFromString('café'))
    })

    it('takes a doc as a tracked insert of its whole content', async function () {
      const upload = await prepareUpload(
        bytesOf('hello'),
        { pathname: 'main.tex', tracking: { userId: 'user-1', ts: TS } },
        CONFIG
      )
      const ranges = JSON.parse(
        new TextDecoder().decode(upload.contents[1].bytes)
      )
      expect(ranges).to.deep.equal({
        comments: [],
        trackedChanges: [
          {
            range: { pos: 0, length: 5 },
            tracking: {
              type: 'insert',
              userId: 'user-1',
              ts: TS.toISOString(),
            },
          },
        ],
      })
      expect(upload.rangesBlob?.getHash()).to.equal(
        blobHashFromBuffer(Buffer.from(upload.contents[1].bytes))
      )
    })

    it('does not track an empty doc', async function () {
      const upload = await prepareUpload(
        new Uint8Array(),
        { pathname: 'main.tex', tracking: { userId: 'user-1', ts: TS } },
        CONFIG
      )
      expect(upload.rangesBlob).to.be.undefined
      expect(upload.contents).to.have.length(1)
    })
  })

  describe('replaceFileOperations', function () {
    const blob = new Blob(blobHashFromString('new'), 3, 3)

    it('adds a file where there is none', function () {
      const operations = replaceFileOperations(null, 'a.tex', blob)
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.instanceOf(AddFileOperation)
      expect(operations[0].toRaw()).to.deep.equal({
        pathname: 'a.tex',
        file: { hash: blob.getHash(), stringLength: 3 },
      })
    })

    it('removes the file it replaces first', function () {
      const operations = replaceFileOperations(
        File.fromString('old'),
        'a.tex',
        blob
      )
      expect(operations.map(op => op.constructor)).to.deep.equal([
        MoveFileOperation,
        AddFileOperation,
      ])
      expect(operations[0].toRaw()).to.deep.equal({
        pathname: 'a.tex',
        newPathname: '',
      })
    })

    it('leaves a file with the same content alone', function () {
      const file = File.createLazyFromBlobs(blob)
      expect(replaceFileOperations(file, 'a.tex', blob)).to.deep.equal([])
    })

    it('only sets the metadata of a file with the same content', function () {
      const file = File.createLazyFromBlobs(blob)
      const operations = replaceFileOperations(file, 'a.tex', blob, undefined, {
        main: true,
      })
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.instanceOf(SetFileMetadataOperation)
    })
  })

  describe('uploadOperations', function () {
    it('edits a doc it is uploaded over in place, as the server does', async function () {
      const file = File.fromString('hello world')
      const upload = await prepareUpload(
        bytesOf('hello there world'),
        { pathname: 'main.tex', tracking: { userId: 'user-1', ts: TS } },
        CONFIG
      )
      const operations = uploadOperations(file, 'main.tex', upload, {
        importedAt: TS,
        tracking: { userId: 'user-1', ts: TS },
      })
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.instanceOf(EditFileOperation)
      file.edit(
        (operations[0] as EditFileOperation).getOperation() as TextOperation
      )
      expect(file.getContent()).to.equal('hello there world')
      expect(file.getTrackedChanges().asSorted()).to.have.length(1)
    })

    it('replaces a doc where editing it in place would make too long a change', async function () {
      const file = File.fromString('')
      // Each \u0001 takes six characters in JSON.
      const upload = await prepareUpload(
        bytesOf('\u0001'.repeat(1024 * 1024 + 1)),
        { pathname: 'main.tex' },
        CONFIG
      )
      expect(
        uploadOperations(file, 'main.tex', upload, { importedAt: TS }).map(
          op => op.constructor
        )
      ).to.deep.equal([MoveFileOperation, AddFileOperation])
    })

    it('replaces a doc whose content is not loaded', async function () {
      const upload = await prepareUpload(
        bytesOf('new'),
        { pathname: 'main.tex' },
        CONFIG
      )
      const file = File.createLazyFromBlobs(
        new Blob(blobHashFromString('old'), 3, 3)
      )
      expect(
        uploadOperations(file, 'main.tex', upload, { importedAt: TS }).map(
          op => op.constructor
        )
      ).to.deep.equal([MoveFileOperation, AddFileOperation])
    })

    it('replaces a binary file with a doc', async function () {
      const upload = await prepareUpload(
        bytesOf('new'),
        { pathname: 'main.tex' },
        CONFIG
      )
      const file = File.createLazyFromBlobs(
        new Blob(blobHashFromBuffer(Buffer.from([0x00])), 1)
      )
      expect(
        uploadOperations(file, 'main.tex', upload, { importedAt: TS }).map(
          op => op.constructor
        )
      ).to.deep.equal([MoveFileOperation, AddFileOperation])
    })

    it('adds a file where there is none', async function () {
      const upload = await prepareUpload(
        bytesOf('new'),
        { pathname: 'main.tex' },
        CONFIG
      )
      expect(
        uploadOperations(null, 'main.tex', upload, { importedAt: TS }).map(
          op => op.constructor
        )
      ).to.deep.equal([AddFileOperation])
    })

    it('adds text whose name is not a doc’s as a file rather than a doc', async function () {
      const upload = await prepareUpload(
        bytesOf('a,b\r\n1,2\r\n'),
        { pathname: 'data.csv' },
        CONFIG
      )
      const [operation] = uploadOperations(null, 'data.csv', upload, {
        importedAt: TS,
      })
      const file = (operation as AddFileOperation).getFile()
      expect(file.getMetadata()).to.deep.equal({ importedAt: TS.toISOString() })
      expect(isDocumentMetadata(file.getMetadata())).to.be.false
    })

    it('adds a doc with no metadata', async function () {
      const upload = await prepareUpload(
        bytesOf('new'),
        { pathname: 'main.tex' },
        CONFIG
      )
      const [operation] = uploadOperations(null, 'main.tex', upload, {
        importedAt: TS,
      })
      expect(
        (operation as AddFileOperation).getFile().getMetadata()
      ).to.deep.equal({})
    })
  })

  describe('nextChangeLength', function () {
    const blob = new Blob(blobHashFromString('new'), 3, 3)
    const add = (pathname: string) =>
      Operation.addFile(pathname, File.createLazyFromBlobs(blob))
    const edit = (pathname: string) =>
      Operation.editFile(pathname, new TextOperation().insert('x'))

    it('takes everything where nothing is added', function () {
      expect(nextChangeLength([edit('a.tex'), edit('b.tex')])).to.equal(2)
    })

    it('stops before an added file', function () {
      expect(nextChangeLength([edit('a.tex'), add('b.tex')])).to.equal(1)
    })

    it('takes an added file alone', function () {
      expect(nextChangeLength([add('a.tex'), add('b.tex')])).to.equal(1)
    })

    it('takes an added file with the removal of the file it replaces', function () {
      const operations = [
        edit('a.tex'),
        Operation.removeFile('b.tex'),
        add('b.tex'),
        edit('b.tex'),
      ]
      expect(nextChangeLength(operations)).to.equal(1)
      expect(nextChangeLength(operations.slice(1))).to.equal(2)
    })

    it('does not take the removal of another file with it', function () {
      expect(
        nextChangeLength([Operation.removeFile('a.tex'), add('b.tex')])
      ).to.equal(1)
    })

    it('cuts where the change would grow too long', function () {
      const long = (pathname: string) =>
        Operation.editFile(pathname, new TextOperation().insert('x'.repeat(40)))
      const operations = [long('a.tex'), long('b.tex'), long('c.tex')]
      const oneLength = jsonByteLength([operations[0]])
      expect(nextChangeLength(operations, oneLength * 2)).to.equal(2)
      expect(
        nextChangeLength([...operations, add('d.tex')], oneLength * 2)
      ).to.equal(2)
    })

    it('measures the change in bytes, not characters', function () {
      const accented = (pathname: string) =>
        Operation.editFile(pathname, new TextOperation().insert('é'.repeat(40)))
      const operations = [accented('a.tex'), accented('b.tex')]
      const chars = JSON.stringify(operations[0].toRaw()).length
      expect(nextChangeLength(operations, chars * 2)).to.equal(1)
    })

    it('takes one operation however long it is', function () {
      expect(nextChangeLength([edit('a.tex'), edit('b.tex')], 1)).to.equal(1)
    })
  })
})
