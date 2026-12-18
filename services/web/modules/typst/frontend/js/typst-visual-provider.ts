/**
 * CodeMirror visual-mode (WYSIWYG) provider for Typst documents.
 *
 * Registered via `overleafModuleImports.sourceEditorVisualExtensions` in
 * settings. This makes `isCmVisualEditorAvailable('*.typ')` return true, which
 * enables the Code/Visual toggle for Typst files in the source editor.
 *
 * The returned extensions decorate the Typst Lezer syntax tree so that markup
 * syntax (`*bold*`, `_emph_`, `= heading`) is hidden / styled in visual mode —
 * the Typst analogue of the LaTeX `latexVisualExtensions()` path.
 */
import type { Extension } from '@codemirror/state'
import { typstVisualDecorations } from './visual/typst-visual-decorations'

/** Unique id used for the per-file-type editor-mode storage key. */
export const id = 'typst'

/** File extensions this provider supplies visual-mode extensions for. */
const VISUAL_EXTENSIONS = new Set(['typ'])

/**
 * Returns the CodeMirror visual-mode extensions for the given file extension.
 * An empty array means "no visual mode for this extension", which keeps the
 * provider from claiming file types it does not handle.
 */
export function getExtensions(fileExt: string): Extension[] {
  if (VISUAL_EXTENSIONS.has(fileExt)) {
    return [typstVisualDecorations]
  }
  return []
}

export default getExtensions