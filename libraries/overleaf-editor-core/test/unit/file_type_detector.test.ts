import { expect, describe, beforeEach, afterEach, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  needsContent,
  detectBuffer,
  detectFile,
} from '../../lib/file_type_detector.ts'
import { detectUpload } from '../../lib/file_type.ts'

// Small enough to exercise the size and length limits with tiny fixtures.
const MAX_DOC_LENGTH = 32

const CONFIG: import('../../lib/file_type_detector.ts').FileTypeConfig = {
  textExtensions: ['tex', 'txt'],
  editableFilenames: ['latexmkrc', '.latexmkrc', 'makefile'],
  maxDocLength: MAX_DOC_LENGTH,
}

describe('file type detector', function () {
  let tmpDir: string

  beforeEach(async function () {
    tmpDir = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), 'file-type-detector-')
    )
  })

  afterEach(async function () {
    await fs.promises.rm(tmpDir, { recursive: true, force: true })
  })

  /**
   * The two entry points have to agree on every row of the table, so each case
   * below runs through both: detectFile with the content spooled to disk, and
   * detectBuffer with it in memory.
   */
  async function detect(
    bytes: string | Buffer,
    pathname: string,
    existingType: import('../../lib/file_type_detector.ts').ExistingType
  ): Promise<import('../../lib/file_type_detector.ts').DetectedType> {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
    const localPath = path.join(tmpDir, 'spooled')
    await fs.promises.writeFile(localPath, buffer)

    const fromFile = await detectFile(pathname, localPath, existingType, CONFIG)
    const fromBuffer = detectBuffer(buffer, { pathname, existingType }, CONFIG)
    expect(fromBuffer).to.deep.equal(fromFile)
    return fromFile
  }

  describe('the filename', function () {
    it('accepts a listed extension', async function () {
      expect(await detect('hello', 'dir/main.tex', null)).to.deep.equal({
        kind: 'text',
        content: 'hello',
      })
    })

    it('accepts a listed extension in upper case', async function () {
      expect(await detect('hello', 'MAIN.TeX', null)).to.have.property(
        'kind',
        'text'
      )
    })

    it('rejects an extension that is not listed', async function () {
      expect(await detect('hello', 'main.png', null)).to.deep.equal({
        kind: 'binary',
      })
    })

    it('rejects a name that only starts with a listed extension', async function () {
      expect(await detect('hello', 'dir/.tex', null)).to.deep.equal({
        kind: 'binary',
      })
    })

    it('reads the extension from the file name, not a folder', async function () {
      expect(await detect('hello', 'dir.tex/main', null)).to.deep.equal({
        kind: 'binary',
      })
    })

    it('accepts a name from the editable filenames list', async function () {
      expect(await detect('hello', 'dir/Makefile', null)).to.have.property(
        'kind',
        'text'
      )
    })

    it('skips the name check for a file that is already a doc', async function () {
      expect(await detect('hello', 'main.png', 'doc')).to.have.property(
        'kind',
        'text'
      )
    })

    it('still applies the name check for a file that is not a doc', async function () {
      expect(await detect('hello', 'main.png', 'file')).to.deep.equal({
        kind: 'binary',
      })
    })

    it('keeps a binary file binary at a text pathname', async function () {
      expect(await detect('hello', 'main.tex', 'file')).to.deep.equal({
        kind: 'binary',
      })
    })
  })

  describe('the content', function () {
    it('rejects a file that is too large to be worth reading', async function () {
      const bytes = 'a'.repeat(3 * MAX_DOC_LENGTH + 1)
      expect(await detect(bytes, 'main.tex', 'doc')).to.deep.equal({
        kind: 'binary',
      })
    })

    it('rejects content at the character limit', async function () {
      const bytes = 'a'.repeat(MAX_DOC_LENGTH)
      expect(await detect(bytes, 'main.tex', null)).to.deep.equal({
        kind: 'binary',
      })
    })

    it('accepts content just below the character limit', async function () {
      const bytes = 'a'.repeat(MAX_DOC_LENGTH - 1)
      expect(await detect(bytes, 'main.tex', null)).to.have.property(
        'kind',
        'text'
      )
    })

    it('rejects content with a NUL byte', async function () {
      const bytes = Buffer.from('ab\u0000cd', 'utf8')
      expect(await detect(bytes, 'main.tex', null)).to.deep.equal({
        kind: 'binary',
      })
    })

    it('rejects bytes that encode a lone surrogate', async function () {
      // U+D800, an unpaired high surrogate, in the three-byte form a UTF-8
      // encoder would use for it.
      const bytes = Buffer.from([0xed, 0xa0, 0x80])
      expect(await detect(bytes, 'main.tex', null)).to.deep.equal({
        kind: 'binary',
      })
    })

    it('rejects a character outside the basic multilingual plane', async function () {
      // Valid UTF-8 can only ever produce surrogates in pairs, so this row is
      // caught whether the rule tests high surrogates or both halves. The wider
      // range matters for content decoded as UTF-16, which web does and this
      // module does not — see the note in the module header.
      const bytes = Buffer.from('a\u{1F600}b', 'utf8')
      expect(await detect(bytes, 'main.tex', null)).to.deep.equal({
        kind: 'binary',
      })
    })

    it('rejects little-endian utf-16 announced by a byte order mark', async function () {
      // A byte order mark followed by "hi": text a reader can make sense of,
      // which still cannot be stored as text without losing the bytes.
      const bytes = Buffer.from([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00])
      expect(await detect(bytes, 'main.tex', null)).to.deep.equal({
        kind: 'binary',
      })
    })

    it('rejects bytes that are not valid utf-8', async function () {
      // Every byte here stands for a printable latin1 character, so the encoding
      // is the only thing that makes this a binary file.
      const bytes = Buffer.from([0x68, 0xe9, 0x69])
      expect(await detect(bytes, 'main.tex', null)).to.deep.equal({
        kind: 'binary',
      })
    })

    it('accepts multi-byte utf-8', async function () {
      expect(
        await detect(Buffer.from('héi', 'utf8'), 'main.tex', null)
      ).to.deep.equal({ kind: 'text', content: 'héi' })
    })

    it('accepts an empty file', async function () {
      expect(await detect('', 'main.tex', null)).to.deep.equal({
        kind: 'text',
        content: '',
      })
    })
  })

  describe('needsContent', function () {
    it('is false for an existing binary file', function () {
      expect(needsContent('main.tex', 10, 'file', CONFIG)).to.equal(false)
    })

    it('is false for a name that cannot hold text', function () {
      expect(needsContent('main.png', 10, null, CONFIG)).to.equal(false)
    })

    it('is true for a name that cannot hold text but is already a doc', function () {
      expect(needsContent('main.png', 10, 'doc', CONFIG)).to.equal(true)
    })

    it('is false above three times the character limit', function () {
      expect(
        needsContent('main.tex', 3 * MAX_DOC_LENGTH + 1, null, CONFIG)
      ).to.equal(false)
    })

    it('is true at three times the character limit', function () {
      expect(
        needsContent('main.tex', 3 * MAX_DOC_LENGTH, null, CONFIG)
      ).to.equal(true)
    })

    it('skips the size gate when the size is not known', function () {
      expect(needsContent('main.tex', null, null, CONFIG)).to.equal(true)
    })
  })

  describe('the config', function () {
    it('rejects a config without a document length', function () {
      // Every length comparison against undefined is false, which reads as "no
      // limit" rather than as a misconfiguration.
      expect(() =>
        needsContent(
          'main.tex',
          10,
          null,
          // @ts-expect-error deliberately bad input
          { textExtensions: [], editableFilenames: [] }
        )
      ).to.throw(TypeError)
    })

    it('rejects a config without the extension lists', function () {
      expect(() =>
        needsContent(
          'main.tex',
          10,
          null,
          // @ts-expect-error deliberately bad input
          { maxDocLength: MAX_DOC_LENGTH }
        )
      ).to.throw(TypeError)
    })
  })

  describe('classifying bytes the browser holds', function () {
    // The browser has no Buffer and no native utf-8 validator, and the rule has to
    // be the one the server applies or the two disagree about what is a doc.
    it('reads content out of a plain Uint8Array', function () {
      const bytes = new TextEncoder().encode('hello\n')

      expect(
        detectBuffer(bytes, { pathname: 'main.tex' }, CONFIG)
      ).to.deep.equal({ kind: 'text', content: 'hello\n' })
    })

    it('keeps a byte order mark in the content', function () {
      const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69])

      expect(
        detectBuffer(bytes, { pathname: 'main.tex' }, CONFIG)
      ).to.deep.equal({ kind: 'text', content: '\ufeffhi' })
    })

    it('calls bytes that are not utf-8 binary', function () {
      const bytes = new Uint8Array([0x68, 0xff, 0xfe, 0x69])

      expect(
        detectBuffer(bytes, { pathname: 'main.tex' }, CONFIG)
      ).to.deep.equal({ kind: 'binary' })
    })
  })

  describe('classifying an upload', function () {
    const upload = (bytes: number[], pathname = 'main.tex') =>
      detectUpload(new Uint8Array(bytes), { pathname }, CONFIG)

    it('takes utf-8 as detectBuffer does', function () {
      expect(upload([0x68, 0x69])).to.deep.equal({
        kind: 'text',
        content: 'hi',
      })
    })

    it('takes latin1 as a doc, each byte its own code point', function () {
      expect(upload([0x80, 0xe9])).to.deep.equal({
        kind: 'text',
        content: '\u0080\u00e9',
      })
    })

    it('takes utf-16le with a byte order mark as a doc, keeping the mark', function () {
      expect(upload([0xff, 0xfe, 0x68, 0x00])).to.deep.equal({
        kind: 'text',
        content: '\ufeffh',
      })
    })

    it('drops a trailing odd byte of utf-16le, as Node does', function () {
      expect(upload([0xff, 0xfe, 0x61, 0x00, 0x62])).to.deep.equal({
        kind: 'text',
        content: '\ufeffa',
      })
      expect(
        Buffer.from([0xff, 0xfe, 0x61, 0x00, 0x62]).toString('utf16le')
      ).to.equal('\ufeffa')
    })

    it('calls utf-16le with a lone surrogate binary', function () {
      expect(upload([0xff, 0xfe, 0x00, 0xd8, 0x68, 0x00])).to.deep.equal({
        kind: 'binary',
      })
    })

    it('calls latin1 with a null binary', function () {
      expect(upload([0x68, 0x00, 0xe9])).to.deep.equal({ kind: 'binary' })
    })

    it('calls latin1 binary where the name does not allow a doc', function () {
      expect(upload([0x68, 0xe9], 'main.png')).to.deep.equal({ kind: 'binary' })
    })

    it('decodes all of a latin1 upload longer than one decoding chunk', function () {
      const bytes = new Uint8Array(20000).fill(0xe9)

      expect(
        detectUpload(
          bytes,
          { pathname: 'main.tex' },
          { ...CONFIG, maxDocLength: 2 * bytes.length }
        )
      ).to.deep.equal({ kind: 'text', content: '\u00e9'.repeat(20000) })
    })

    it('holds latin1 to the length limit', function () {
      expect(upload(new Array(MAX_DOC_LENGTH).fill(0xe9))).to.deep.equal({
        kind: 'binary',
      })
    })
  })
})
