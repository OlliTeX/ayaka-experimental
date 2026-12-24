/**
 * Normalise a doc's line endings to \n, as web's import path does
 * (`FileSystemImportManager.importFile` splits on /\r\n|\n|\r/, and
 * `addFileToHistory` joins with \n). CodeMirror drops CRs when it opens a doc,
 * so content that kept them would put every edit at the wrong offset.
 *
 * NOTE: not part of `detectBuffer`, whose callers (history-v1 among them) rely
 * on it leaving the bytes alone.
 */
export function normaliseLineEndings(content: string): string {
  return content.split(/\r\n|\n|\r/).join('\n')
}
