import { EditorState, EditorStateConfig } from '@codemirror/state'
import { historyField } from '@codemirror/commands'
import { debugConsole } from '@/utils/debugging'

/** How many docs to keep, each entry holding a copy of the doc it was left in. */
const DEFAULT_LIMIT = 8

/**
 * The editor states of docs the editor has shown, so that coming back to one of them can
 * be undone from where it was left.
 *
 * Switching docs builds a new `EditorState`, and a new state has no undo history: what
 * was typed before the switch could not be undone after coming back to the doc. So the
 * state is kept as it was left, in the serialised form that is the only one the history
 * can be carried in.
 *
 * That form holds the doc's text as well, which is what says whether the history still
 * describes the doc being opened: undo works by positions, and a doc that somebody else
 * has edited in the meantime is not the one those positions were recorded against. Such
 * a doc is opened as a doc opened for the first time is, with nothing to undo, rather
 * than with a history that would rewrite text it never saw.
 */
export class RetainedDocStates {
  /** In least-recently-left first order, which is the order entries are dropped in. */
  private readonly states = new Map<string, any>()

  // eslint-disable-next-line no-useless-constructor
  constructor(private readonly limit = DEFAULT_LIMIT) {}

  /**
   * Keep the state a doc is being left in.
   *
   * Called with the state the view still holds: once the next one has been built, the
   * doc's history exists nowhere else.
   */
  retain(docId: string, state: EditorState) {
    // Re-inserted rather than updated, so that the doc most recently left is last and
    // the one dropped below is the one left longest ago.
    this.states.delete(docId)
    this.states.set(docId, state.toJSON({ history: historyField }))
    while (this.states.size > this.limit) {
      const [oldest] = this.states.keys()
      this.states.delete(oldest)
    }
  }

  /**
   * Follow the docs a change moved: hold a renamed one under the name it now has, and
   * forget one that is gone.
   *
   * A doc is left under the id it had then, and a rename — of the doc or of a folder
   * above it, by this session or another — can happen at any time after that. Left
   * under the old name, its state is one nothing looks up again, so coming back to the
   * doc would lose everything it could undo. A deleted doc's state is a copy of text
   * nothing can come back to, and a file created at that pathname later would be
   * offered it, `restore`'s check of the text being all that stands in the way and an
   * empty doc matching an emptied one.
   *
   * Takes the whole batch, a folder rename being one move per doc beneath it, and
   * makes one pass: the order decides which state is dropped when the limit is
   * reached, and rebuilding is how an entry keeps its place — being renamed is not
   * being left.
   */
  followMoves(moves: { pathname: string; newPathname: string }[]) {
    // Where each doc we hold a state for ends up, resolved in the order the change
    // made the moves: a change can move a file more than once — two renames in one
    // window travel as `a -> b` and then `b -> c` — and moves do not compose. A name
    // being moved onto loses whatever was there, that doc having gone for the move to
    // be possible.
    const held = new Map([...this.states.keys()].map(name => [name, name]))
    for (const { pathname, newPathname } of moves) {
      const old = held.get(pathname)
      held.delete(pathname)
      held.delete(newPathname)
      if (old !== undefined && newPathname) held.set(newPathname, old)
    }

    // Rebuilt in the order the states were left in, which is the order they are
    // dropped in when the limit is reached: being moved is not being left. A doc that
    // is gone is left out — its state is a copy of text nothing can come back to, and
    // a file created at that pathname later would be offered it, `restore`'s check of
    // the text being all that stands in the way.
    const names = new Map([...held].map(([a, b]) => [b, a]))
    const entries = [...this.states.entries()]
    this.states.clear()
    for (const [pathname, state] of entries) {
      const newPathname = names.get(pathname)
      if (newPathname) this.states.set(newPathname, state)
    }
  }

  /**
   * The state this doc was left in, or null if it cannot be picked up again.
   *
   * The entry is used up either way: it describes the doc as it was left, so it says
   * nothing about the doc after this, and holding it would only keep a copy of the text
   * alive. The state it returns replaces it as soon as this doc is left again.
   */
  restore(
    docId: string,
    doc: string,
    config: EditorStateConfig
  ): EditorState | null {
    const serialised = this.states.get(docId)
    if (!serialised) return null
    this.states.delete(docId)
    // The doc as it stands, against the doc the history was recorded on.
    if (serialised.doc !== doc) return null
    try {
      return EditorState.fromJSON(serialised, config, { history: historyField })
    } catch (error) {
      debugConsole.error(
        '[retainedDocStates] could not pick the doc state up again',
        error
      )
      return null
    }
  }
}
