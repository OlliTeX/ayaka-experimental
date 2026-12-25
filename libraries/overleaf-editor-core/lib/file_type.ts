/**
 * Whether a file is an editable doc or a binary file, at a given pathname.
 *
 * The rules mirror web's Uploads/FileTypeManager and the type decision in web's
 * ThirdPartyDataStore/UpdateMerger, which together classify a file that travels
 * through web's update endpoints. Every integration that writes to history
 * directly has to reach the same verdict for the same bytes at the same
 * pathname, otherwise a project changes the type of a file just by crossing the
 * otMigrationStage boundary.
 *
 * The two disagree on one thing: an upload (FileTypeManager alone) takes text that
 * is not UTF-8 as a doc, decoded, and a sync (UpdateMerger) takes it as binary.
 * `detectBuffer` applies the sync's rule and `detectUpload` the upload's.
 *
 * This is a different question from the one lib/string_length.ts answers.
 * That one says whether history *can* hold content as text: it caps at
 * TextOperation.MAX_STRING_LENGTH (3 MiB) and looks for high surrogates only.
 * This one says whether a file *should be* a doc: it caps at web's
 * max_doc_length (2 MiB) and rejects either half of a surrogate pair. That is
 * why the limit and the lists are injected rather than taken from editor-core's
 * own constants — they are web's rule, and editor-core has no
 * @overleaf/settings dependency and must not gain one.
 *
 * Everything here works from bytes the caller already has, so it runs in a
 * browser too. `detectFile`, which reads the content off a disk, is in
 * lib/file_type_detector.ts.
 */

export type DetectedType =
  | { kind: 'text'; content: string }
  | { kind: 'binary' }

export type ExistingType = 'doc' | 'file' | null | undefined

export type FileTypeConfig = {
  /** extensions without a leading dot, as web's settings.textExtensions carries them */
  textExtensions: ReadonlyArray<string>
  /** whole file names, lower case */
  editableFilenames: ReadonlyArray<string>
  /** web's max_doc_length, in characters */
  maxDocLength: number
}

function validateConfig(config: FileTypeConfig) {
  if (
    !config ||
    !Array.isArray(config.textExtensions) ||
    !Array.isArray(config.editableFilenames) ||
    !Number.isFinite(config.maxDocLength)
  ) {
    // A missing maxDocLength would make every length comparison below false,
    // which reads as "no limit" rather than as a misconfiguration.
    throw new TypeError('fileTypeDetector: bad config')
  }
}

/**
 * @return whether the name alone allows the file to be a doc
 */
function isTextFilename(pathname: string, config: FileTypeConfig): boolean {
  const basename = pathname.slice(pathname.lastIndexOf('/') + 1).toLowerCase()
  const dot = basename.lastIndexOf('.')
  // As `path.extname` reads it: a name that only starts with a dot has none.
  const extension = dot > 0 ? basename.slice(dot) : ''
  const extensions = new Set(config.textExtensions.map(ext => `.${ext}`))
  return (
    extensions.has(extension) || config.editableFilenames.includes(basename)
  )
}

/**
 * Whether the content has to be read before the file can be classified.
 *
 * `false` is a verdict, not a maybe: every case that gets here is a binary file,
 * decided from the name and the size alone.
 *
 * @param pathname target pathname, project-relative
 * @param byteLength null when the size is not known yet, which
 *        skips the size gate
 * @param existingType type of what is at the pathname now, if
 *        anything
 */
function needsContent(
  pathname: string,
  byteLength: number | null,
  existingType: ExistingType,
  config: FileTypeConfig
): boolean {
  validateConfig(config)

  // A binary file stays a binary file whatever the update looks like: no update
  // to an existing file comes out of web's UpdateMerger._determineFileType as
  // anything but a file.
  if (existingType === 'file') {
    return false
  }

  // A file that is already a doc stays eligible to be one whatever its name
  // says, which is how web keeps a doc a doc after a rename to a name that is
  // not in the text-extension list.
  if (existingType !== 'doc' && !isTextFilename(pathname, config)) {
    return false
  }

  // A character takes at most three bytes in the only encoding that can yield an
  // editable doc, so anything above this cannot come in under the character
  // limit below.
  if (byteLength !== null && byteLength > 3 * config.maxDocLength) {
    return false
  }

  return true
}

/**
 * Whether a decoded string can be stored as a doc.
 */
function isEditableString(content: string, config: FileTypeConfig): boolean {
  if (content.length >= config.maxDocLength) {
    return false
  }
  if (content.includes('\x00')) {
    return false
  }
  // High and low surrogate code units, i.e. non-BMP characters. Only paired ones
  // can reach here from valid UTF-8: a lone surrogate is not valid UTF-8, so
  // those bytes have already been turned away. Kept whole because web applies
  // the same rule to content it decoded as UTF-16, where a lone one can occur.
  if (/[\uD800-\uDFFF]/.test(content)) {
    return false
  }
  return true
}

/**
 * Classify content already held in memory.
 *
 * A `kind: 'text'` verdict promises the bytes are valid UTF-8, so the content
 * can be handed back to where it came from as the bytes that arrived.
 */
function detectBuffer(
  bytes: Uint8Array,
  { pathname, existingType }: { pathname: string; existingType?: ExistingType },
  config: FileTypeConfig
): DetectedType {
  if (!needsContent(pathname, bytes.byteLength, existingType, config)) {
    return { kind: 'binary' }
  }

  // Anything that is not UTF-8 cannot be kept in sync, so web treats it as
  // binary regardless of what it decodes to (UpdateMerger.mjs, isBinary). The
  // verdict is acted on here rather than returned alongside the decoded content:
  // carrying it for a caller to honour is what let a latin1 file become a doc
  // with its bytes re-serialised as UTF-8.
  //
  // `ignoreBOM` keeps a byte order mark in the content, as Node's
  // `toString('utf-8')` does, and the decoder is the validator: a browser
  // has neither Buffer nor the native validator, and one rule has to serve both.
  let content
  try {
    content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes
    )
  } catch {
    return { kind: 'binary' }
  }

  if (!isEditableString(content, config)) {
    return { kind: 'binary' }
  }
  return { kind: 'text', content }
}

/**
 * Classify an upload, by the rule web's upload path applies.
 *
 * Unlike `detectBuffer`, text that is not UTF-8 can still be a doc: it is decoded
 * as UTF-16LE where it starts with that byte order mark and as latin1 otherwise,
 * and the doc holds the decoded text. That rewrites the bytes, which an upload has
 * always done and a sync must not.
 *
 * There is no existing type to pass: `FileSystemImportManager.importFile` decides
 * from the name and the bytes alone, whatever the pathname holds now.
 */
function detectUpload(
  bytes: Uint8Array,
  { pathname }: { pathname: string },
  config: FileTypeConfig
): DetectedType {
  if (!needsContent(pathname, bytes.byteLength, null, config)) {
    return { kind: 'binary' }
  }
  const content = decodeAsAnUpload(bytes)
  if (content === null || !isEditableString(content, config)) {
    return { kind: 'binary' }
  }
  return { kind: 'text', content }
}

/** As `FileTypeManager._detectEncoding` chooses, and Node then decodes. */
function decodeAsAnUpload(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes
    )
  } catch { /* ignored */ }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    try {
      // As Node's utf16le does, a trailing odd byte is dropped, not an error.
      return new TextDecoder('utf-16le', {
        fatal: true,
        ignoreBOM: true,
      }).decode(bytes.subarray(0, bytes.length - (bytes.length % 2)))
    } catch {
      return null
    }
  }
  // NOTE: by hand, not with TextDecoder: a browser reads the label latin1 as
  // windows-1252, where Node's latin1 is ISO-8859-1, each byte its own code point.
  let content = ''
  for (let start = 0; start < bytes.length; start += 8192) {
    content += String.fromCharCode(...bytes.subarray(start, start + 8192))
  }
  return content
}

export { needsContent, detectBuffer, detectUpload, isTextFilename }
