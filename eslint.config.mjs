// ESLint flat config for ayakaleaf-pro (eslint 10 + typescript-eslint v8).
//
// Replaces the deleted eslintrc-era configs. Scoped to HIGH-VALUE correctness
// rules (real bugs, undefined vars, unresolved imports, hook misuse) rather than
// exhaustive style — formatting is owned by Prettier (eslint-config-prettier
// disables the rules that would fight it).
//
// Only packages already declared in the root package.json devDependencies are
// imported (PnP fails on undeclared imports).
//
// Run:  yarn lint        (whole repo, --max-warnings 0)
//       yarn lint:fix    (auto-fix)

import js from '@eslint/js'
import globals from 'globals'
import tsPlugin from '@typescript-eslint/eslint-plugin'
import tsParser from '@typescript-eslint/parser'
import importPlugin from 'eslint-plugin-import'
import promisePlugin from 'eslint-plugin-promise'
import nPlugin from 'eslint-plugin-n'
import mochaPlugin from 'eslint-plugin-mocha'
import chaiFriendly from 'eslint-plugin-chai-friendly'
import cypressPlugin from 'eslint-plugin-cypress'
import reactPlugin from 'eslint-plugin-react'
import reactHooksPlugin from 'eslint-plugin-react-hooks'
import jsxA11yPlugin from 'eslint-plugin-jsx-a11y'
import eslintConfigPrettier from 'eslint-config-prettier'

const tsRecommendedRules = tsPlugin.configs.recommended.rules

export default [
  {
    ignores: [
      // Pug-compiled view templates: generated build artifacts (gitignored by
      // services/web/.gitignore), not hand-written source. CI never sees them
      // (untracked); ignoring here keeps the local ratchet consistent with CI.
      '**/app/views/**/*.js',
      '**/node_modules/**',
      // Yarn-generated PnP runtime files: machine-local, regenerated on every
      // lockfile change — linting them made the ratchet counts fluctuate (their
      // embedded eslint-disable comments change with each resolution).
      '.pnp.cjs',
      '.pnp.loader.mjs',
      // Vendored ShareJS bundle: Babel-transpiled iterator helpers throw
      // inside finally by design; we do not hand-maintain that shape.
      'services/web/frontend/js/vendor/libs/sharejs.js',
      // Vendored ONNX runtime wasm glue: minified Emscripten output; we do not
      // hand-maintain that shape.
      'services/web/modules/symbol-palette/frontend/js/recognition/assets/ort-wasm-simd-threaded.mjs',
      // Generated vendor artifacts: hunspell wasm glue (emscripten) and the
      // lezer grammar outputs — machine-generated, not app code (the lezer
      // .mjs files are git-ignored; ignoring them here keeps local/CI counts
      // consistent and out of the baseline).
      'services/web/frontend/js/features/source-editor/hunspell/wasm/**',
      'services/web/modules/autoformatter/frontend/js/tex-fmt/wasm/**',
      'services/web/frontend/js/features/source-editor/lezer-bibtex/bibtex.mjs',
      'services/web/frontend/js/features/source-editor/lezer-bibtex/bibtex.terms.mjs',
      'services/web/frontend/js/features/source-editor/lezer-latex/latex.mjs',
      'services/web/frontend/js/features/source-editor/lezer-latex/latex.terms.mjs',
      // OSS-Fuzz harnesses (upstream): intentionally nasty patterns
      // (control-character regexes, random buffers) — not app code.
      'fuzz/**',
      '**/.yarn/**',
      '**/.cache/**',
      '**/public/static/**',
      '**/public/javascripts/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/*.min.js',
      '**/locales_patches/**',
      '**/public/img/**',
      // Webpack-generated public assets. These paths are gitignored build
      // output, not hand-written source; keep them out of local/CI lint debt.
      'services/web/public/js/**',
      'services/web/public/minjs/**',
      'services/web/public/stylesheets/**',
      'services/web/public/fonts/**',
      'services/web/public/images/**',
      'services/web/public/*.mjs',
      'services/web/public/*.mjs.LICENSE.txt',
      'services/web/public/*.[0-9a-f]*.mjs',
      'services/web/public/*.[0-9a-f]*.mjs.LICENSE.txt',
      // Non-JS / non-source files that must never be parsed as JavaScript:
      // YAML fixtures (docker-compose etc.) and editor backup files. Without
      // these, `eslint .` tries to parse them and floods the ratchet with
      // "(parse-error)" buckets that are not lint debt.
      '**/*.yml',
      '**/*.yaml',
      '**/*.bak',
    ],
  },

  // JS recommended baseline for every file.
  js.configs.recommended,

  // TypeScript sources: type-agnostic recommended rules + pragmatic overrides
  // matching the old .eslintrc.js intent.
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: { '@typescript-eslint': tsPlugin },
    rules: {
      ...tsRecommendedRules,
      // no-undef is a false-positive factory in TypeScript: it does not
      // understand TS types, globals, enum members, or namespace-merged
      // identifiers. typescript-eslint explicitly recommends disabling it for
      // TS files (the TS compiler is the authority on undefined there).
      'no-undef': 'off',
      '@typescript-eslint/no-var-requires': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { args: 'none', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-empty-function': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-this-alias': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/ban-ts-comment': 'off',
      '@typescript-eslint/no-use-before-define': [
        'error',
        { functions: false, classes: false, variables: false },
      ],
      // TS function overloads and declaration merging are legitimate language
      // features; the base ESLint no-redeclare false-positives on them. The
      // TS-aware rule permits overloads; tsc stays the authority for genuine
      // redeclarations (gated by the typecheck ratchet).
      'no-redeclare': 'off',
      '@typescript-eslint/no-redeclare': 'error',
    },
  },

  // Plain JS/JSX sources.
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs', '**/*.jsx'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      // ratchet burn: several legacy .js files contain JSX; without jsx
      // parsing they were parse-error debt instead of real lint findings
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node, ...globals.mocha },
    },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': [
        'warn',
        { args: 'none', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      'no-use-before-define': [
        'error',
        { functions: false, classes: false, variables: false },
      ],
    },
  },

  // Plugins available repo-wide.
  {
    plugins: {
      import: importPlugin,
      promise: promisePlugin,
      n: nPlugin,
      mocha: mochaPlugin,
      'chai-friendly': chaiFriendly,
      cypress: cypressPlugin,
      react: reactPlugin,
      'react-hooks': reactHooksPlugin,
      'jsx-a11y': jsxA11yPlugin,
    },
    settings: {
      react: { version: 'detect' },
    },
    rules: {
      'import/no-extraneous-dependencies': 'off',
      'promise/always-return': 'off',
      'promise/catch-or-return': 'off',
      // React rules: the source already carries targeted eslint-disable comments
      // for these; registering the plugins makes those directives resolve instead
      // of erroring with "rule not found". Keep the high-value ones on.
      'react/jsx-key': 'error',
      'react/jsx-uses-react': 'off',
      'react/react-in-jsx-scope': 'off',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },

  // JSX/TSX accessibility rules.
  {
    files: ['**/*.tsx', '**/*.jsx'],
    plugins: { 'jsx-a11y': jsxA11yPlugin },
    rules: {
      'jsx-a11y/anchor-has-content': 'warn',
    },
  },

  // Test files: test globals + relaxed assertion rules.
  {
    files: [
      '**/test/**',
      '**/tests/**',
      '**/*.test.*',
      '**/*.spec.*',
      '**/cypress/**',
      '**/__mocks__/**',
      '**/__fixtures__/**',
    ],
    languageOptions: {
      // 'should' is provided at runtime by test/unit/bootstrap.mjs (chai.should())
      globals: {
        ...globals.mocha,
        ...globals.node,
        ...globals.browser,
        should: 'writable',
      },
    },
    rules: {
      'chai-friendly/no-unused-expressions': 'off',
      'no-unused-expressions': 'off',
      '@typescript-eslint/no-unused-expressions': 'off',
    },
  },

  // Prettier owns formatting: must come last to disable conflicting rules.
  eslintConfigPrettier,
]
