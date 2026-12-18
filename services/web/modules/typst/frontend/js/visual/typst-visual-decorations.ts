import {
  Decoration,
  DecorationSet,
  ViewPlugin,
  ViewUpdate,
} from '@codemirror/view'
import { EditorState, Range } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { Tree } from '@lezer/common'

/**
 * Typst visual-mode (WYSIWYG) decorations.
 *
 * The Typst Lezer grammar (codemirror-lang-typst) exposes markup syntax as
 * discrete nodes: `Strong` wraps `*…*` with `Star` delimiter children, `Emph`
 * wraps `_…_` with `Underscore` children, and `Heading` wraps `= …` with
 * `HeadingMarker` children.
 *
 * In visual mode we:
 *   1. hide those delimiter nodes (Decoration.replace) so the markup syntax
 *      disappears, leaving rendered content — the core WYSIWYG effect;
 *   2. apply styling classes to the formatted content so the visual theme can
 *      render bold / italic / headings.
 *
 * Delimiters are only hidden when their nearest wrapper ancestor is the matching
 * wrapper (tracked with an enter/leave ancestor stack), so `*`/`_` used as math
 * operators inside `Equation`/`Math` are left untouched.
 */

// wrapper node name -> the delimiter node type that opens/closes it
const WRAPPER_DELIMS: Array<[string, string]> = [
  ['Strong', 'Star'],
  ['Emph', 'Underscore'],
  ['Heading', 'HeadingMarker'],
]

// wrapper node name -> class applied to its formatted content. Strong and
// Heading reuse the existing LaTeX visual-mode classes (ol-cm-strong /
// ol-cm-heading) so Typst renders consistently; Emph gets a new italic class.
const WRAPPER_CONTENT_CLASS: Array<[string, string]> = [
  ['Strong', 'ol-cm-strong'],
  ['Emph', 'ol-cm-emph'],
  ['Heading', 'ol-cm-heading'],
]

const WRAPPER_NAMES = new Set(WRAPPER_DELIMS.map(([wrapper]) => wrapper))

const delimiterWrapperFor = (typeName: string): string | null => {
  for (const [wrapper, delim] of WRAPPER_DELIMS) {
    if (typeName === delim) return wrapper
  }
  return null
}

const contentClassFor = (typeName: string): string | null => {
  for (const [wrapper, cls] of WRAPPER_CONTENT_CLASS) {
    if (typeName === wrapper) return cls
  }
  return null
}

export const typstVisualDecorations = ViewPlugin.define(
  view => {
    const createDecorations = (
      state: EditorState,
      tree: Tree | undefined
    ): DecorationSet => {
      if (!tree) return Decoration.none

      const decorations: Range<Decoration>[] = []
      // stack of wrapper node names currently being visited (ancestor context)
      const stack: string[] = []

      for (const { from, to } of view.visibleRanges) {
        stack.length = 0
        tree.iterate({
          from,
          to,
          enter: (nodeRef): void => {
            const typeName = nodeRef.type.name

            // 1. hide markup delimiter nodes whose nearest wrapper is the match
            const wrapper = delimiterWrapperFor(typeName)
            if (wrapper !== null && stack[stack.length - 1] === wrapper) {
              decorations.push(
                Decoration.replace({
                  inclusive: false,
                  cooperative: true,
                }).range(nodeRef.from, nodeRef.to)
              )
            }

            // 2. style the formatted content of Strong / Emph / Heading. The
            //    whole wrapper range is marked; the delimiters inside it are
            //    hidden by Decoration.replace above, so only the content shows.
            const contentClass = contentClassFor(typeName)
            if (contentClass !== null) {
              const node = nodeRef.node
              if (node.to > node.from) {
                decorations.push(
                  Decoration.mark({ class: contentClass, inclusive: false }).range(
                    node.from,
                    node.to
                  )
                )
              }
            }

            if (WRAPPER_NAMES.has(typeName)) stack.push(typeName)
          },
          leave: (nodeRef): void => {
            if (WRAPPER_NAMES.has(nodeRef.type.name)) stack.pop()
          },
        })
      }

      return Decoration.set(decorations, true)
    }

    let previousTree = syntaxTree(view.state)

    return {
      decorations: createDecorations(view.state, previousTree),
      update(update: ViewUpdate): void {
        const tree = syntaxTree(update.state)

        // still parsing: map existing decorations over the changes
        if (
          tree.type === previousTree.type &&
          tree.length < update.view.viewport.to
        ) {
          this.decorations = this.decorations.map(update.changes)
        } else if (tree !== previousTree || update.viewportChanged) {
          previousTree = tree
          this.decorations = createDecorations(update.state, tree)
        }
      },
    }
  },
  {
    decorations(value) {
      return value.decorations
    },
  }
)

export default typstVisualDecorations