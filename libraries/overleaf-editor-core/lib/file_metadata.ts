import type { FileMetadata } from './types.ts'

/**
 * The metadata keys a doc can carry: `main` marks the project's root doc,
 * `mainBibliography` the bibliography references are added to. Everything else a
 * file's metadata holds records where it came from.
 */
const DOCUMENT_METADATA_KEYS = ['main', 'mainBibliography'] as const

/**
 * Whether metadata holds nothing but the keys a doc can carry, which is what
 * makes a file a doc rather than a file.
 */
function isDocumentMetadata(metadata?: FileMetadata): boolean {
  return Object.keys(metadata ?? {}).every(key =>
    (DOCUMENT_METADATA_KEYS as readonly string[]).includes(key)
  )
}

/**
 * Metadata for a file classified as binary. History works out whether a file
 * is text from its blob, so without metadata a binary file whose bytes are
 * text, such as a `.csv`, opens as a doc.
 */
function importedFileMetadata(importedAt: Date): FileMetadata {
  return { importedAt: importedAt.toISOString() }
}

/**
 * Whether metadata carries a document flag.
 */
function hasDocumentMetadataFlag(
  metadata: FileMetadata | undefined,
  key: (typeof DOCUMENT_METADATA_KEYS)[number]
): boolean {
  return Boolean((metadata as Record<string, unknown> | undefined)?.[key])
}

/**
 * Metadata with one document flag set or cleared, keeping the others.
 *
 * Metadata is replaced wholesale by SetFileMetadataOperation, so changing one
 * flag means writing out the rest of them too. A cleared flag is left out rather
 * than set to false, so a file carrying none has empty metadata.
 */
function withDocumentMetadataFlag(
  metadata: FileMetadata,
  key: (typeof DOCUMENT_METADATA_KEYS)[number],
  value: boolean
): FileMetadata {
  const next: FileMetadata = {}
  for (const documentKey of DOCUMENT_METADATA_KEYS) {
    if (
      documentKey === key
        ? value
        : hasDocumentMetadataFlag(metadata, documentKey)
    ) {
      next[documentKey] = true
    }
  }
  return next
}

export {
  DOCUMENT_METADATA_KEYS,
  isDocumentMetadata,
  hasDocumentMetadataFlag,
  importedFileMetadata,
  withDocumentMetadataFlag,
}
