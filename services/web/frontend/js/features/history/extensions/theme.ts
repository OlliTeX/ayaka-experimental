import { EditorView } from '@codemirror/view'
import { Compartment, TransactionSpec } from '@codemirror/state'
import { FontFamily, LineHeight, userStyles } from '@/shared/utils/styles'
import { ThemeCache } from '@/features/source-editor/utils/theme-cache'

export type Options = {
  fontSize: number
  fontFamily: FontFamily
  lineHeight: LineHeight
  dark: boolean
}

const optionsThemeConf = new Compartment()

export const theme = (options: Options) => [
  baseTheme,
  optionsThemeConf.of(createThemeFromOptions(options)),
]

const tooltipThemeCache = new ThemeCache()

const createThemeFromOptions = ({
  fontSize = 12,
  fontFamily = 'monaco',
  lineHeight = 'normal',
  dark,
}: Options) => {
  // Theme styles that depend on settings
  const styles = userStyles({ fontSize, fontFamily, lineHeight })

  return [
    dark ? darkTheme : lightTheme,
    EditorView.editorAttributes.of({
      style: Object.entries({
        '--font-size': styles.fontSize,
        '--source-font-family': styles.fontFamily,
        '--line-height': styles.lineHeight,
      })
        .map(([key, value]) => `${key}: ${value}`)
        .join(';'),
    }),
    tooltipThemeCache.get({
      '.cm-tooltip': {
        '--font-size': styles.fontSize,
        '--source-font-family': styles.fontFamily,
      },
    }),
  ]
}

const lightTheme = EditorView.theme({
  '&.cm-editor.cm-editor': {
    colorScheme: 'light',
    backgroundColor: 'var(--bg-light-primary)',
  },
  '.cm-content': {
    color: '#000',
  },
})

// Colours from the overleaf_dark editor theme
const darkTheme = EditorView.theme(
  {
    '&.cm-editor.cm-editor': {
      colorScheme: 'dark',
      backgroundColor: '#1b222c',
    },
    '.cm-content': {
      color: '#f8f8f2',
    },
    '.cm-gutters': {
      backgroundColor: '#1b222c',
      borderRightColor: 'transparent',
      color: 'rgb(144, 145, 148)',
    },
  },
  { dark: true }
)

const baseTheme = EditorView.theme({
  '.cm-content': {
    fontSize: 'var(--font-size)',
    fontFamily: 'var(--source-font-family)',
    lineHeight: 'var(--line-height)',
  },
  '.cm-gutters': {
    fontSize: 'var(--font-size)',
    lineHeight: 'var(--line-height)',
  },
  '.cm-lineNumbers': {
    fontFamily: 'var(--source-font-family)',
  },
  '.cm-tooltip': {
    // NOTE: fontFamily is not set here, as most tooltips use the UI font
    fontSize: 'var(--font-size)',
  },
})

export const setOptionsTheme = (options: Options): TransactionSpec => {
  return {
    effects: optionsThemeConf.reconfigure(createThemeFromOptions(options)),
  }
}
