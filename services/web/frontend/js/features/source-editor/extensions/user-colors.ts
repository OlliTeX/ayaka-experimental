import { EditorView } from '@codemirror/view'

// The 'editor-theme' expression (see getUserColorClassName): saturated in a
// light editor, pastel in a dark one, both expressions taken from the editor's
// surface set. Like .user-color-follows-theme, but by the editor's theme rather
// than the page's. Include it in every editor that shows user colours.
export const userColorsTheme = EditorView.baseTheme({
  '&light .user-color-follows-editor-theme': {
    '--user-color-pastel-bg': 'var(--user-color-pastel-bg-light)',
    '--user-color-saturated-bg': 'var(--user-color-saturated-bg-light)',
    '--user-color-bg': 'var(--user-color-saturated-bg)',
    '--user-color-text': 'var(--user-color-saturated-text)',
  },
  '&dark .user-color-follows-editor-theme': {
    '--user-color-pastel-bg': 'var(--user-color-pastel-bg-dark)',
    '--user-color-saturated-bg': 'var(--user-color-saturated-bg-dark)',
  },
  // The neutral colour is too light to see on a white editor
  '&light .user-color-neutral.user-color-follows-editor-theme': {
    '--user-color-bg': 'var(--neutral-70)',
    '--user-color-text': 'var(--white)',
  },
})
