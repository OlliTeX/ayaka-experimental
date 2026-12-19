import {
  Decoration,
  DecorationSet,
  WidgetType,
  ViewPlugin,
  ViewUpdate,
} from '@codemirror/view'
import { EditorState, Range } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { type SyntaxNode, type Tree } from '@lezer/common'

/**
 * Typst visual-mode (WYSIWYG) decorations.
 *
 * The Typst Lezer grammar (codemirror-lang-typst) exposes markup syntax as
 * discrete nodes: `Strong` wraps `*…*` with `Star` delimiter children, `Emph`
 * wraps `_…_` with `Underscore` children, `Heading` wraps `= …` with
 * `HeadingMarker` children, bullet lists wrap `-` in a `ListMarker` child of
 * `ListItem`, numbered lists wrap `+` / `1.` in an `EnumMarker` child of
 * `EnumItem`, and `$…$` equations wrap their delimiters in `Dollar` nodes
 * (`Equation` directly contains `Dollar`, `Math`, `Dollar`).
 *
 * In visual mode we:
 *   1. hide those delimiter nodes (Decoration.replace) so the markup syntax
 *      disappears, leaving rendered content — the core WYSIWYG effect;
 *   2. apply styling classes to the formatted content so the visual theme can
 *      render bold / italic / headings. Headings additionally get a level-aware
 *      class (`ol-cm-heading-1`…`-6`, level = HeadingMarker text length);
 *   3. replace list markers with what Typst renders them as: bullet `-` → `•`,
 *      auto-increment `+` → the computed ordinal `N.` (per-container sibling
 *      count). Explicit numeric markers (`1.`) are left as source: they already
 *      match the rendered form and may carry non-default starts.
 *
 * Delimiters are only hidden when their nearest wrapper ancestor is the matching
 * wrapper (tracked with an enter/leave ancestor stack), so `*`/`_` used as math
 * operators inside `Equation`/`Math` are left untouched. `Dollar` nodes are only
 * hidden when their parent is an `Equation`: the grammar's code-mode tokenizer
 * also produces `Dollar` tokens outside equations, where they must stay visible.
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

// Typst heading levels run 1..6; deeper markers clamp to the last level.
const MAX_HEADING_LEVEL = 6

// Bullet lists (`-`) render as this glyph in Typst's default style.

/**
 * Renders plain text as a widget (the Typst bullet glyph / enum ordinals).
 * `eq` keeps identical widgets equal so CM reuses their DOM across updates.
 */
class PlainTextWidget extends WidgetType {
  constructor(private readonly text: string) {
    super()
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.textContent = this.text
    return span
  }

  eq(other: WidgetType): boolean {
    return other instanceof PlainTextWidget && other.text === this.text
  }
}

const BULLET_WIDGET = new PlainTextWidget('•')

// Explicit numeric enum markers ("1.", "2.") — left visible as source.
const EXPLICIT_ENUM_MARKER = /^\d+\.$/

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

/** Level-aware heading class: `ol-cm-heading-1` … `ol-cm-heading-6`. */
const headingLevelClass = (heading: SyntaxNode): string => {
  const marker = heading.getChild('HeadingMarker')
  const level = marker
    ? Math.min(MAX_HEADING_LEVEL, Math.max(1, marker.to - marker.from))
    : 1
  return `ol-cm-heading-${level}`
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
      // per-container EnumItem counter, used for the ordinal widgets. The
      // iterator is document-order, so entering each EnumItem increments its
      // container's count before the item's EnumMarker child is visited.
      const enumOrdinals = new Map<SyntaxNode, number>()

      for (const { from, to } of view.visibleRanges) {
        stack.length = 0
        tree.iterate({
          from,
          to,
          enter: (nodeRef): void => {
            const typeName = nodeRef.type.name
            const node = nodeRef.node

            // 1. hide markup delimiter nodes whose nearest wrapper is the match
            const wrapper = delimiterWrapperFor(typeName)
            if (wrapper !== null && stack[stack.length - 1] === wrapper) {
              decorations.push(
                Decoration.replace({
                  inclusive: false,
                  cooperative: true,
                }).range(node.from, node.to)
              )
            }

            // 1b. hide equation delimiters, but only inside an Equation (the
            // code-mode tokenizer also emits Dollar tokens elsewhere).
            if (typeName === 'Dollar' && node.parent?.name === 'Equation') {
              decorations.push(
                Decoration.replace({
                  inclusive: false,
                  cooperative: true,
                }).range(node.from, node.to)
              )
            }

            // 2. style the formatted content of Strong / Emph / Heading. The
            //    whole wrapper range is marked; the delimiters inside it are
            //    hidden by Decoration.replace above, so only the content shows.
            const contentClass = contentClassFor(typeName)
            if (contentClass !== null && node.to > node.from) {
              decorations.push(
                Decoration.mark({ class: contentClass, inclusive: false }).range(
                  node.from,
                  node.to
                )
              )
              if (typeName === 'Heading') {
                decorations.push(
                  Decoration.mark({
                    class: headingLevelClass(node),
                    inclusive: false,
                  }).range(node.from, node.to)
                )
              }
            }

            // 3a. bullet list markers (`-`) render as `•` in Typst.
            if (typeName === 'ListMarker') {
              decorations.push(
                Decoration.replace({
                  widget: BULLET_WIDGET,
                  inclusive: false,
                  cooperative: true,
                }).range(node.from, node.to)
              )
            }

            // 3b. numbered list markers: auto-increment `+` becomes the
            // computed ordinal `N.`; explicit numeric markers stay as source.
            if (typeName === 'EnumMarker') {
              const item = node.parent
              const container = item?.parent
              let ordinal = 1
              if (container !== undefined && container !== null) {
                ordinal = (enumOrdinals.get(container) ?? 0) + 1
                enumOrdinals.set(container, ordinal)
              }
              const markerText = state.sliceDoc(node.from, node.to)
              if (!EXPLICIT_ENUM_MARKER.test(markerText)) {
                decorations.push(
                  Decoration.replace({
                    widget: new PlainTextWidget(`${ordinal}.`),
                    inclusive: false,
                    cooperative: true,
                  }).range(node.from, node.to)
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