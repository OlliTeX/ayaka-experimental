import fs from 'node:fs'
import os from 'node:os'
import Path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RuleTester } from 'eslint'
import tsParser from '@typescript-eslint/parser'
import json from '@eslint/json'
import noThrowInCallback from '../../no-throw-in-callback.js'
import noRawReqAccess from '../../no-raw-req-access.js'
import preferKebabUrl from '../../prefer-kebab-url.js'
import noUnnecessaryTrans from '../../no-unnecessary-trans.js'
import shouldUnescapeTrans from '../../should-unescape-trans.js'
import preferTooltipLabel from '../../prefer-tooltip-label.js'
import noGeneratedEditorThemes from '../../no-generated-editor-themes.js'
import viDoMockValidPath from '../../require-vi-doMock-valid-path.js'
import requireCioSnakeCaseProperties from '../../require-cio-snake-case-properties.js'
import requireRelForDocsLinks from '../../require-rel-for-docs-links.js'
import noConsecutiveSpacesInLocales from '../../no-consecutive-spaces-in-locales.js'
import noStraightApostrophesInLocales from '../../no-straight-apostrophes-in-locales.js'
import frenchTypographyInLocales from '../../french-typography-in-locales.js'
import sortedKeysInLocales from '../../sorted-keys-in-locales.js'
import noOrphanLocaleKeys from '../../no-orphan-locale-keys.js'
import noPluralSuffixInLocales from '../../no-plural-suffix-in-locales.js'
import localeVariablesMatchEn from '../../locale-variables-match-en.js'
import noMochaBefore from '../../no-mocha-before.js'
import oneSuitePerSpec from '../../one-suite-per-spec.js'
import noParseReqOptions from '../../no-parse-req-options.js'
import requireMongoConnectionClose from '../../require-mongo-connection-close.js'

const __filename = fileURLToPath(import.meta.url)

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tsParser,
    ecmaVersion: 'latest',
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
})

const jsonRuleTester = new RuleTester({
  plugins: { json },
  language: 'json/json',
})

ruleTester.run('prefer-kebab-url', preferKebabUrl, {
  valid: [
    { code: `app.get('/foo-bar')` },
    { code: `app.get('/foo-bar/:id')` },
    { code: `router.post('/foo-bar')` },
    { code: `router.get('/foo-bar/:id/:name/:age')` },
    { code: `webRouter.get('/foo-bar/:user_id/(ProjectName)/get-info')` },
    { code: `webApp.post('/foo-bar/:user_id/(ProjectName)/get-info')` },
    {
      code: `router.get(/^\\/download\\/project\\/([^/]*)\\/output\\/output\\.pdf$/)`,
    },
    {
      code: `webRouter.get(/^\\/project\\/([^/]*)\\/user\\/([0-9a-f]+)\\/build\\/([0-9a-f-]+)\\/output\\/(.*)$/)`,
    },
  ],
  invalid: [
    {
      code: `app.get('/fooBar')`,
      errors: [
        { message: 'Route path should be in kebab-case.', suggestions: 1 },
      ],
    },
    {
      code: `app.get('/fooBar/:id')`,
      errors: [
        { message: 'Route path should be in kebab-case.', suggestions: 1 },
      ],
    },
    {
      code: `webRouter.get('/foo_bar/:id/FooBar/:name/fooBar')`,
      errors: [
        { message: 'Route path should be in kebab-case.', suggestions: 1 },
      ],
    },
    {
      code: `router.get(/^\\/downLoad\\/pro-ject\\/([^/]*)\\/OutPut\\/out-put\\.pdf$/)`,
      errors: [
        {
          message: 'Route path should be in kebab-case.',
          suggestions: [
            {
              desc: 'Change to kebab-case: /^\\/down-load\\/pro-ject\\/([^/]*)\\/out-put\\/out-put\\.pdf$/',
              output: `router.get(/^\\/down-load\\/pro-ject\\/([^/]*)\\/out-put\\/out-put\\.pdf$/)`,
            },
          ],
        },
      ],
    },
  ],
})

ruleTester.run('no-unnecessary-trans', noUnnecessaryTrans, {
  valid: [
    { code: `<Trans i18nKey="test" components={{ strong: <strong/> }}/>` },
  ],
  invalid: [
    {
      code: `<Trans i18nKey="test" values={{ test: 'foo '}}/>`,
      errors: [{ message: `Use t('…') when there are no components` }],
    },
    {
      code: `<Trans i18nKey="test" />`,
      errors: [{ message: `Use t('…') when there are no components` }],
      output: `{t('test')}`,
    },
  ],
})

ruleTester.run('should-unescape-trans', shouldUnescapeTrans, {
  valid: [
    {
      code: `<Trans i18nKey="test" components={{ strong: <strong/> }}/>`,
    },
    {
      code: `<Trans i18nKey="test" values={{ foo: 'bar' }} components={{ strong: <strong/> }} shouldUnescape tOptions={{ interpolation: { escapeValue: true } }}/>`,
    },
  ],
  invalid: [
    {
      code: `<Trans i18nKey="test" values={{ foo: 'bar' }} components={{ strong: <strong/> }} />`,
      errors: [{ message: 'Trans with values must have shouldUnescape' }],
      output: `<Trans i18nKey="test" values={{ foo: 'bar' }}\nshouldUnescape components={{ strong: <strong/> }} />`,
    },
    {
      code: `<Trans i18nKey="test" values={{ foo: 'bar' }} components={{ strong: <strong/> }} shouldUnescape />`,
      errors: [
        {
          message:
            'Trans with shouldUnescape must have tOptions.interpolation.escapeValue',
        },
      ],
      output: `<Trans i18nKey="test" values={{ foo: 'bar' }} components={{ strong: <strong/> }} shouldUnescape\ntOptions={{ interpolation: { escapeValue: true } }} />`,
    },
  ],
})

ruleTester.run('prefer-tooltip-label', preferTooltipLabel, {
  valid: [
    {
      code: `<OLTooltip id="a" type="label" description={t('copy')}><button>x</button></OLTooltip>`,
    },
    {
      code: `<OLTooltip id="a" description={t('info')}><button aria-label={t('copy')}>x</button></OLTooltip>`,
    },
    {
      code: `<OLTooltip id="a" description={t('copy')}><span><OLIconButton accessibilityLabel={t('copy')} /></span></OLTooltip>`,
    },
    {
      code: `<OLTooltip id="a" description={t('info')}>{condition ? <button aria-label={t('copy')} /> : null}</OLTooltip>`,
    },
    {
      code: `<OLIconButton accessibilityLabel={t('copy')} tooltip={{ description: t('info') }} />`,
    },
  ],
  invalid: [
    {
      code: `<OLTooltip id="a" description={t('copy')}><button aria-label={t('copy')}>x</button></OLTooltip>`,
      errors: [
        {
          message:
            'The tooltip text repeats this label. Use type="label" on the OLTooltip and remove the label from the trigger',
        },
      ],
    },
    {
      code: `<OLTooltip id="a" description="Copy"><OLButton accessibilityLabel="Copy" /></OLTooltip>`,
      errors: [
        {
          message:
            'The tooltip text repeats this label. Use type="label" on the OLTooltip and remove the label from the trigger',
        },
      ],
    },
    {
      code: `<OLTooltip id="a" type="label" description={t('copy')}><button aria-label={t('copy')}>x</button></OLTooltip>`,
      errors: [
        {
          message:
            'The tooltip text repeats this label. Remove it, or set type="label" only where the tooltip names its trigger',
        },
      ],
    },
    {
      code: `<OLTooltip id="a" description={t('copy')}><OLIconButton accessibilityLabel={t('copy')} /></OLTooltip>`,
      errors: [
        {
          message:
            'Use the tooltip prop of OLIconButton instead of wrapping it in OLTooltip',
        },
      ],
    },
    {
      code: `<OLTooltip id="a" description={t('copy')}>{condition ? <button aria-label={t('copy')} /> : null}</OLTooltip>`,
      errors: [
        {
          message:
            'The tooltip text repeats this label. Use type="label" on the OLTooltip and remove the label from the trigger',
        },
      ],
    },
    {
      code: `<OLTooltip id="a" description="Copy"><button aria-label={\`Copy\`} /></OLTooltip>`,
      errors: [
        {
          message:
            'The tooltip text repeats this label. Use type="label" on the OLTooltip and remove the label from the trigger',
        },
      ],
    },
    {
      code: `<OLTooltip id="a" description={t('copy')}>{a ? <OLIconButton accessibilityLabel={t('copy')} /> : b && <OLIconButton accessibilityLabel={t('copy')} />}</OLTooltip>`,
      errors: [
        {
          message:
            'Use the tooltip prop of OLIconButton instead of wrapping it in OLTooltip',
        },
        {
          message:
            'Use the tooltip prop of OLIconButton instead of wrapping it in OLTooltip',
        },
      ],
    },
  ],
})

const noGeneratedEditorThemesError =
  'EditorView.theme and EditorView.baseTheme each add CSS to the page for every instance of the theme. Store the theme in a variable and reuse it instead.'
ruleTester.run('no-generated-editor-themes', noGeneratedEditorThemes, {
  valid: [
    {
      code: `EditorView.theme({ '.cm-editor': { color: 'black' } })`,
    },
    {
      code: `const theme = EditorView.theme({ '.cm-editor': { color: 'black' } })`,
    },
  ],
  invalid: [
    {
      code: `function createTheme() { return EditorView.theme({ '.cm-editor': { color: 'black' } }) }`,
      errors: [
        {
          message: noGeneratedEditorThemesError,
        },
      ],
    },
    {
      code: `() => EditorView.theme({ '.cm-editor': { color: 'black' } })`,
      errors: [
        {
          message: noGeneratedEditorThemesError,
        },
      ],
    },
    {
      code: `class Foo { createTheme() { return EditorView.theme({ '.cm-editor': { color: 'black' } }) } }`,
      errors: [
        {
          message: noGeneratedEditorThemesError,
        },
      ],
    },
  ],
})

ruleTester.run('domock-require-valid-path', viDoMockValidPath, {
  valid: [
    {
      code: 'vi.doMock("../../require-vi-doMock-valid-path.js")',
      filename: __filename,
    },
    {
      code: 'const filename = "../../require-vi-doMock-valid-path.js"; vi.doMock(filename);',
      filename: __filename,
    },
  ],
  invalid: [
    {
      code: "vi.doMock('../../require-vi-doMock-valid-path2')",
      filename: __filename,
      errors: [
        {
          message:
            'The path "../../require-vi-doMock-valid-path2" in vi.doMock() cannot be resolved relative to the current file.',
          suggestions: [],
        },
      ],
    },
    {
      code: 'const filename = "../../require-vi-doMock-valid-path2.js"; vi.doMock(filename);',
      filename: __filename,
      errors: [
        {
          message:
            'The first argument of vi.doMock() must be (or resolve to) a string literal representing a path.',
          suggestions: [],
        },
      ],
    },
  ],
})

ruleTester.run(
  'require-cio-snake-case-properties',
  requireCioSnakeCaseProperties,
  {
    valid: [
      // updateUserAttributes with snake_case keys
      {
        code: `CustomerIoHandler.updateUserAttributes(userId, { plan_type: 'free', group_size: 10 })`,
      },
      // Modules.promises.hooks.fire with snake_case keys
      {
        code: `Modules.promises.hooks.fire('setUserProperties', userId, { plan_type: 'free', last_active: 123 })`,
      },
      // Modules.hooks.fire with snake_case keys
      {
        code: `Modules.hooks.fire('setUserProperties', userId, { plan_type: 'free' })`,
      },
      // Single-word keys are valid snake_case
      {
        code: `CustomerIoHandler.updateUserAttributes(userId, { email: 'a@b.com', role: 'admin' })`,
      },
      // Computed/dynamic keys are skipped
      {
        code: `CustomerIoHandler.updateUserAttributes(userId, { [dynamicKey]: true })`,
      },
      // Spread elements are skipped
      {
        code: `CustomerIoHandler.updateUserAttributes(userId, { ...existingAttrs })`,
      },
      // Unrelated function calls are not checked
      {
        code: `SomeOtherHandler.updateUserAttributes(userId, { camelCase: true })`,
      },
      // fire() with a different event name is not checked
      {
        code: `Modules.promises.hooks.fire('someOtherEvent', userId, { camelCase: true })`,
      },
    ],
    invalid: [
      // camelCase key in updateUserAttributes
      {
        code: `CustomerIoHandler.updateUserAttributes(userId, { planType: 'free' })`,
        errors: [
          {
            message: `Customer.io attribute 'planType' must be in snake_case.`,
          },
        ],
      },
      // kebab-case string key
      {
        code: `CustomerIoHandler.updateUserAttributes(userId, { 'plan-type': 'free' })`,
        errors: [
          {
            message: `Customer.io attribute 'plan-type' must be in snake_case.`,
          },
        ],
      },
      // PascalCase key
      {
        code: `CustomerIoHandler.updateUserAttributes(userId, { PlanType: 'free' })`,
        errors: [
          {
            message: `Customer.io attribute 'PlanType' must be in snake_case.`,
          },
        ],
      },
      // camelCase in Modules.promises.hooks.fire
      {
        code: `Modules.promises.hooks.fire('setUserProperties', userId, { planType: 'free' })`,
        errors: [
          {
            message: `Customer.io attribute 'planType' must be in snake_case.`,
          },
        ],
      },
      // camelCase in Modules.hooks.fire
      {
        code: `Modules.hooks.fire('setUserProperties', userId, { planType: 'free' })`,
        errors: [
          {
            message: `Customer.io attribute 'planType' must be in snake_case.`,
          },
        ],
      },
      // Multiple invalid keys report multiple errors
      {
        code: `CustomerIoHandler.updateUserAttributes(userId, { planType: 'free', groupSize: 10, plan_term: 'annual' })`,
        errors: [
          {
            message: `Customer.io attribute 'planType' must be in snake_case.`,
          },
          {
            message: `Customer.io attribute 'groupSize' must be in snake_case.`,
          },
        ],
      },
    ],
  }
)

const noThrowInCallbackMessage =
  'Pass the error to the callback instead of throwing in callback-based code.'
ruleTester.run('no-throw-in-callback', noThrowInCallback, {
  valid: [
    // Calling the callback with an error is fine
    { code: `function foo(cb) { cb(new Error()) }` },
    // async functions may throw (they return a rejected promise)
    { code: `async function foo(cb) { throw new Error() }` },
    // Last param not a callback name — not a callback-style function
    { code: `function foo(data) { throw new Error() }` },
    // No params at all
    { code: `function foo() { throw new Error() }` },
    // throw inside a nested non-callback function is fine
    { code: `function foo(cb) { [1].map(function() { throw new Error() }) }` },
    // throw inside a nested async arrow is fine
    { code: `function foo(cb) { [1].map(async () => { throw new Error() }) }` },
  ],
  invalid: [
    {
      code: `function foo(cb) { throw new Error() }`,
      errors: [{ message: noThrowInCallbackMessage }],
    },
    {
      code: `function foo(callback) { throw new Error() }`,
      errors: [{ message: noThrowInCallbackMessage }],
    },
    {
      code: `function foo(done) { throw new Error() }`,
      errors: [{ message: noThrowInCallbackMessage }],
    },
    {
      code: `function foo(next) { throw new Error() }`,
      errors: [{ message: noThrowInCallbackMessage }],
    },
    {
      code: `function foo(data, cb) { throw new Error() }`,
      errors: [{ message: noThrowInCallbackMessage }],
    },
    {
      code: `const foo = (cb) => { throw new Error() }`,
      errors: [{ message: noThrowInCallbackMessage }],
    },
    // throw in a nested callback-style function inside another callback function
    {
      code: `function foo(cb) { bar(function(done) { throw new Error() }) }`,
      errors: [{ message: noThrowInCallbackMessage }],
    },
  ],
})

ruleTester.run('no-raw-req-access', noRawReqAccess, {
  valid: [
    // validated access goes through parseReq
    { code: `const { params, body } = parseReq(req, schema)` },
    // allowlisted middleware reads raw input explicitly
    { code: `const { query } = getRawReqInput(req)` },
    // writes stay allowed: body parsers and middleware assign req.body
    { code: `req.body = {}` },
    { code: `req.query = parsed` },
    // other request fields are not locked
    { code: `const ua = req.headers['user-agent']` },
    { code: `const s = req.session` },
    // other objects with the same field names are fine
    { code: `const b = options.body` },
    { code: `const { body } = response` },
  ],
  invalid: [
    {
      code: `const id = req.params.project_id`,
      errors: [{ messageId: 'noRawReqAccess', data: { field: 'params' } }],
    },
    {
      code: `if (req.query.force) { doIt() }`,
      errors: [{ messageId: 'noRawReqAccess', data: { field: 'query' } }],
    },
    {
      code: `send(req.body)`,
      errors: [{ messageId: 'noRawReqAccess', data: { field: 'body' } }],
    },
    // computed string access
    {
      code: `const b = req['body']`,
      errors: [{ messageId: 'noRawReqAccess', data: { field: 'body' } }],
    },
    // destructuring reads
    {
      code: `const { body } = req`,
      errors: [{ messageId: 'noRawReqAccess', data: { field: 'body' } }],
    },
    {
      code: `const { params, query } = req`,
      errors: [
        { messageId: 'noRawReqAccess', data: { field: 'params' } },
        { messageId: 'noRawReqAccess', data: { field: 'query' } },
      ],
    },
    // compound assignment reads before writing
    {
      code: `req.body ||= {}`,
      errors: [{ messageId: 'noRawReqAccess', data: { field: 'body' } }],
    },
    // optional chaining
    {
      code: `const q = req?.query`,
      errors: [{ messageId: 'noRawReqAccess', data: { field: 'query' } }],
    },
  ],
})

ruleTester.run('require-rel-for-docs-links', requireRelForDocsLinks, {
  valid: [
    {
      code: `<a href="https://docs.overleaf.com/foo" target="_blank" rel="noopener noreferrer">x</a>`,
    },
    {
      code: `<a href="https://docs.overleaf.com/foo" target="_blank" rel="noreferrer noopener">x</a>`,
    },
    { code: `<a href="/learn/foo" target="_blank">x</a>` },
    { code: `<a href="https://docs.overleaf.com/foo">x</a>` },
    { code: `<a href="https://docs.overleaf.com/foo" target="_self">x</a>` },
    {
      code: `<OLButton href="https://docs.overleaf.com/foo" target="_blank" rel="noopener noreferrer">x</OLButton>`,
    },
    { code: `<OLButton href="https://docs.overleaf.com/foo">x</OLButton>` },
  ],
  invalid: [
    {
      code: `<a href="https://docs.overleaf.com/foo" target="_blank">x</a>`,
      errors: [
        {
          message:
            'Links to docs.overleaf.com with target="_blank" must have rel="noopener noreferrer" to prevent reverse-tabnabbing.',
        },
      ],
      output: `<a href="https://docs.overleaf.com/foo" target="_blank" rel="noopener noreferrer">x</a>`,
    },
    {
      code: `<a href="https://docs.overleaf.com/foo" target="_BLANK">x</a>`,
      errors: [
        {
          message:
            'Links to docs.overleaf.com with target="_blank" must have rel="noopener noreferrer" to prevent reverse-tabnabbing.',
        },
      ],
      output: `<a href="https://docs.overleaf.com/foo" target="_BLANK" rel="noopener noreferrer">x</a>`,
    },
    {
      code: `<a href="https://docs.overleaf.com/foo" target="_blank" rel="noopener">x</a>`,
      errors: [
        {
          message:
            'Links to docs.overleaf.com with target="_blank" must have rel="noopener noreferrer" to prevent reverse-tabnabbing.',
        },
      ],
      output: `<a href="https://docs.overleaf.com/foo" target="_blank" rel="noopener noreferrer">x</a>`,
    },
    {
      code: `<a href="https://docs.overleaf.com/foo" target="_blank" rel="noreferrer">x</a>`,
      errors: [
        {
          message:
            'Links to docs.overleaf.com with target="_blank" must have rel="noopener noreferrer" to prevent reverse-tabnabbing.',
        },
      ],
      output: `<a href="https://docs.overleaf.com/foo" target="_blank" rel="noreferrer noopener">x</a>`,
    },
    {
      code: `<OLButton href="https://docs.overleaf.com/foo" target="_blank">x</OLButton>`,
      errors: [
        {
          message:
            'Links to docs.overleaf.com with target="_blank" must have rel="noopener noreferrer" to prevent reverse-tabnabbing.',
        },
      ],
      output: `<OLButton href="https://docs.overleaf.com/foo" target="_blank" rel="noopener noreferrer">x</OLButton>`,
    },
    {
      // Boolean attribute (no value) - relAttr.value is null, must not crash the fixer.
      code: `<a href="https://docs.overleaf.com/foo" target="_blank" rel />`,
      errors: [
        {
          message:
            'Links to docs.overleaf.com with target="_blank" must have rel="noopener noreferrer" to prevent reverse-tabnabbing.',
        },
      ],
      output: `<a href="https://docs.overleaf.com/foo" target="_blank" rel="noopener noreferrer" />`,
    },
  ],
})

jsonRuleTester.run(
  'no-consecutive-spaces-in-locales',
  noConsecutiveSpacesInLocales,
  {
    valid: [
      { code: '{ "key": "one space" }' },
      { code: '{ "key": "no whitespace" }' },
    ],
    invalid: [
      {
        code: '{ "key": "two  spaces" }',
        errors: [{ messageId: 'consecutiveSpaces' }],
        output: '{ "key": "two spaces" }',
      },
      {
        code: '{ "key": "three   spaces" }',
        errors: [{ messageId: 'consecutiveSpaces' }],
        output: '{ "key": "three spaces" }',
      },
      {
        // \t then space → two consecutive whitespace chars
        code: '{ "key": "tab\\t and" }',
        errors: [{ messageId: 'consecutiveSpaces' }],
        output: '{ "key": "tab and" }',
      },
    ],
  }
)

jsonRuleTester.run(
  'no-straight-apostrophes-in-locales',
  noStraightApostrophesInLocales,
  {
    valid: [
      { code: '{ "key": "no apostrophe" }' },
      { code: '{ "key": "it’s curly" }' },
    ],
    invalid: [
      {
        code: `{ "key": "it's straight" }`,
        errors: [{ messageId: 'straightApostrophe' }],
        output: '{ "key": "it’s straight" }',
      },
    ],
  }
)

jsonRuleTester.run('sorted-keys-in-locales', sortedKeysInLocales, {
  valid: [
    { code: '{\n  "a": "1",\n  "b": "2"\n}\n' },
    { code: '{}' },
    { code: '{ "only": "one" }' },
  ],
  invalid: [
    {
      code: '{\n  "b": "2",\n  "a": "1"\n}\n',
      errors: [{ messageId: 'unsorted' }],
      output: '{\n  "a": "1",\n  "b": "2"\n}\n',
    },
  ],
})

jsonRuleTester.run('french-typography-in-locales', frenchTypographyInLocales, {
  valid: [
    { code: '{ "key": "Bonjour ?" }' },
    { code: '{ "key": "Liste :" }' },
    { code: '{ "key": "« contenu »" }' },
    { code: '{ "key": "abc 123" }' },
    { code: '{ "key": "10 %" }' },
  ],
  invalid: [
    {
      code: '{ "key": "Bonjour?" }',
      errors: 1,
      output: '{ "key": "Bonjour ?" }',
    },
    {
      code: '{ "key": "Bonjour ?" }',
      errors: 1,
      output: '{ "key": "Bonjour ?" }',
    },
    {
      code: '{ "key": "Liste:" }',
      errors: 1,
      output: '{ "key": "Liste :" }',
    },
    {
      code: '{ "key": "«contenu»" }',
      errors: 2,
      output: '{ "key": "« contenu »" }',
    },
    {
      code: '{ "key": "10%" }',
      errors: 1,
      output: '{ "key": "10 %" }',
    },
    {
      code: '{ "key": "sûr(e)" }',
      errors: [
        {
          message:
            'expected point médian "·" instead of "(e)" for inclusive writing',
          suggestions: [
            {
              desc: 'Replace "(e)" with "·e"',
              output: '{ "key": "sûr·e" }',
            },
          ],
        },
      ],
    },
  ],
})

const localesDir = fs.mkdtempSync(Path.join(os.tmpdir(), 'locales-'))
fs.writeFileSync(
  Path.join(localesDir, 'en.json'),
  JSON.stringify({
    key: 'value',
    n_items_one: '__count__ item',
    n_items_other: '__count__ items',
  })
)
const csLocale = Path.join(localesDir, 'cs.json')

jsonRuleTester.run('no-orphan-locale-keys', noOrphanLocaleKeys, {
  valid: [
    { code: '{ "key": "hodnota" }', filename: csLocale },
    {
      code: '{ "n_items_few": "__count__ položky", "n_items_many": "__count__ položky" }',
      filename: csLocale,
    },
  ],
  invalid: [
    {
      code: '{\n  "key": "hodnota",\n  "missing": "chybí"\n}\n',
      filename: csLocale,
      errors: [{ messageId: 'orphan' }],
      output: '{\n  "key": "hodnota"\n}\n',
    },
    {
      code: '{\n  "key_few": "hodnoty"\n}\n',
      filename: csLocale,
      errors: [{ messageId: 'orphan' }],
      output: '{}\n',
    },
  ],
})

jsonRuleTester.run('locale-variables-match-en', localeVariablesMatchEn, {
  valid: [
    { code: '{ "n_items_few": "__count__ položky" }', filename: csLocale },
  ],
  invalid: [
    {
      code: '{ "n_items_few": "položky" }',
      filename: csLocale,
      errors: [{ messageId: 'missing' }],
    },
  ],
})

const noMochaBeforeOptions = [
  { helperPath: 'server-ce/test/helpers/beforeWithReRunOnTestRetry' },
]

ruleTester.run('no-mocha-before', noMochaBefore, {
  valid: [
    {
      code: `beforeEach(function () { setup() })`,
      options: noMochaBeforeOptions,
    },
    {
      code: `import { beforeWithReRunOnTestRetry } from './helpers/beforeWithReRunOnTestRetry'
beforeWithReRunOnTestRetry(function () { setup() })`,
      options: noMochaBeforeOptions,
    },
    {
      // locally defined `before` is not the mocha hook
      code: `function before(fn) { fn() }
before(function () { setup() })`,
      options: noMochaBeforeOptions,
    },
  ],
  invalid: [
    {
      // rename + import added after the last existing import
      filename: 'server-ce/test/foo.spec.ts',
      code: `import { login } from './helpers/login'
before(async function () { this.timeout(1000) })`,
      options: noMochaBeforeOptions,
      errors: 1,
      output: `import { login } from './helpers/login'
import { beforeWithReRunOnTestRetry } from './helpers/beforeWithReRunOnTestRetry'
beforeWithReRunOnTestRetry(async function () { this.timeout(1000) })`,
    },
    {
      // no imports yet: import inserted at the top
      filename: 'server-ce/test/foo.spec.ts',
      code: `before(function () { setup() })`,
      options: noMochaBeforeOptions,
      errors: 1,
      output: `import { beforeWithReRunOnTestRetry } from './helpers/beforeWithReRunOnTestRetry'
beforeWithReRunOnTestRetry(function () { setup() })`,
    },
    {
      // helper already imported: rename only
      filename: 'server-ce/test/foo.spec.ts',
      code: `import { beforeWithReRunOnTestRetry } from './helpers/beforeWithReRunOnTestRetry'
before(function () { setup() })`,
      options: noMochaBeforeOptions,
      errors: 1,
      output: `import { beforeWithReRunOnTestRetry } from './helpers/beforeWithReRunOnTestRetry'
beforeWithReRunOnTestRetry(function () { setup() })`,
    },
    {
      // file inside helpers/: relative path has no directory prefix
      filename: 'server-ce/test/helpers/config.ts',
      code: `before(function () { setup() })`,
      options: noMochaBeforeOptions,
      errors: 1,
      output: `import { beforeWithReRunOnTestRetry } from './beforeWithReRunOnTestRetry'
beforeWithReRunOnTestRetry(function () { setup() })`,
    },
    {
      // two-argument mocha form: report without autofix
      filename: 'server-ce/test/foo.spec.ts',
      code: `before('named hook', function () { setup() })`,
      options: noMochaBeforeOptions,
      errors: 1,
    },
    {
      // no helperPath configured: report without autofix
      filename: 'server-ce/test/foo.spec.ts',
      code: `before(function () { setup() })`,
      errors: 1,
    },
  ],
})

ruleTester.run('one-suite-per-spec', oneSuitePerSpec, {
  valid: [
    {
      code: `import { login } from './helpers/login'
const USER = 'user+foo@example.com'
describe('foo', function () {
  describe('nested', function () { it('works', function () {}) })
  describe('also nested', function () { it('works', function () {}) })
})
function helper() {}`,
    },
    {
      code: `describe.only('foo', function () { it('works', function () {}) })`,
    },
    {
      // locally defined `describe` is not the mocha suite
      code: `function describe(name, fn) { fn() }
describe('foo', function () {})
describe('bar', function () {})`,
    },
  ],
  invalid: [
    {
      code: `describe('foo', function () {})
describe('bar', function () {})`,
      errors: [{ messageId: 'extraSuite', line: 2 }],
    },
    {
      code: `describe('foo', function () {})
context.skip('bar', function () {})
describe.only('baz', function () {})`,
      errors: [
        { messageId: 'extraSuite', line: 2 },
        { messageId: 'extraSuite', line: 3 },
      ],
    },
    {
      code: `describe('foo', function () {})
it('works', function () {})`,
      errors: [{ messageId: 'topLevelTest', line: 2 }],
    },
    {
      code: `it.skip('works', function () {})`,
      errors: [{ messageId: 'topLevelTest', line: 1 }],
    },
  ],
})

ruleTester.run('no-parse-req-options', noParseReqOptions, {
  valid: [
    { code: `const { body } = parseReq(req, schema)` },
    { code: `parseReq(req, schema)` },
    // a same-named option on something that is not parseReq
    { code: `runHandlers(stage, handlers, { logOnly: true })` },
    // still read by something, so not dead yet
    {
      code: `const fooFallbackSchema = z.object({})
export function schemaFor() {
  return fooFallbackSchema
}
`,
    },
    // not a schema, despite the prefix
    { code: `const fallbackLanguageCode = Settings.i18n.defaultLng || 'en'` },
    // an imported fallback schema that is still read
    {
      code: `import { fooFallbackSchema } from './schemas.js'
export const schemas = [fooFallbackSchema]
`,
    },
    // a comment that only sounds like the rollout
    { code: `// fall back to the default language\nfoo()` },
  ],
  invalid: [
    {
      // the common shape: a single rollout option, hugged onto one line
      code: `const { body } = parseReq(req, schema, { logOnly: true })`,
      errors: [{ messageId: 'unexpectedOptions' }],
      output: `const { body } = parseReq(req, schema)`,
    },
    {
      // multiline options. The declaration they read still has a reader in
      // this pass, so it only becomes dead on the next one -- `eslint --fix`
      // re-lints its own output, the RuleTester does not.
      code: `// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const fooFallbackSchema = z.object({})

function foo(req) {
  return parseReq(req, fooSchema, {
    logOnly: true,
    fallbackSchema: fooFallbackSchema,
    logFields: ['body.zipUrl'],
  })
}
`,
      errors: [{ messageId: 'unexpectedOptions' }],
      output: `// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const fooFallbackSchema = z.object({})

function foo(req) {
  return parseReq(req, fooSchema)
}
`,
    },
    {
      // the second pass: nothing reads the declaration any more, so it goes
      // along with the rollout note above it
      code: `// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const fooFallbackSchema = z.object({})

function foo(req) {
  return parseReq(req, fooSchema)
}
`,
      errors: [
        {
          messageId: 'deadFallbackSchema',
          data: { name: 'fooFallbackSchema' },
        },
      ],
      output: `

function foo(req) {
  return parseReq(req, fooSchema)
}
`,
    },
    {
      // a JSDoc block above the rollout note is not part of the note
      code: `/**
 * @type {import('zod').ZodType}
 */
// Rollout-temporary fallback; delete when this route's REQ_VALIDATION_MODE
// instrumentation is removed.
const fooFallbackSchema = z.object({})
`,
      errors: [{ messageId: 'deadFallbackSchema' }],
      output: `/**
 * @type {import('zod').ZodType}
 */

`,
    },
    {
      // an exported declaration, with its rollout note
      code: `// Rollout-temporary fallback; delete when this route's REQ_VALIDATION_MODE
// instrumentation is removed.
export const fooFallbackSchema = z.object({})
`,
      errors: [{ messageId: 'deadFallbackSchema' }],
      output: `
`,
    },
    {
      // an object-literal property
      code: `const schemas = {
  foo: z.object({}),
  // Rollout-temporary fallback; delete when this route's REQ_VALIDATION_MODE
  // instrumentation is removed.
  fooFallbackSchema: z.object({}),
}
`,
      errors: [{ messageId: 'deadFallbackSchema' }],
      output: `const schemas = {
  foo: z.object({}),
${'  '}
}
`,
    },
    {
      // the other rollout name: a `fallback<Thing>Schema` building block
      code: `const fallbackFileSchema = z.object({})
`,
      errors: [
        {
          messageId: 'deadFallbackSchema',
          data: { name: 'fallbackFileSchema' },
        },
      ],
      output: `
`,
    },
    {
      // options forwarded through a variable: reported, not rewritten
      code: `parseReq(req, schema, opts)`,
      errors: [{ messageId: 'unexpectedOptions' }],
    },
    {
      // an unrecognised option keeps its place; only the rollout one goes.
      // The double space is prettier's problem, and format_fix runs after.
      code: `parseReq(req, schema, { logOnly: true, somethingElse: 1 })`,
      errors: [
        {
          messageId: 'rolloutOption',
          data: { callee: 'parseReq', name: 'logOnly' },
        },
      ],
      output: `parseReq(req, schema, {  somethingElse: 1 })`,
    },
    {
      // an unread fallback schema import, next to one that is still read
      code: `import { fooSchema, fooFallbackSchema } from './schemas.js'
parseReq(req, fooSchema)
`,
      errors: [
        {
          messageId: 'deadFallbackSchema',
          data: { name: 'fooFallbackSchema' },
        },
      ],
      output: `import { fooSchema } from './schemas.js'
parseReq(req, fooSchema)
`,
    },
    {
      // the same, split over lines; the blank line is prettier's problem
      code: `import {
  barSchema,
  fooFallbackSchema,
  fooSchema,
} from './schemas.js'
parseReq(req, fooSchema)
use(barSchema)
`,
      errors: [{ messageId: 'deadFallbackSchema' }],
      output: `import {
  barSchema,
${'  '}
  fooSchema,
} from './schemas.js'
parseReq(req, fooSchema)
use(barSchema)
`,
    },
    {
      // nothing left to import, so the whole statement goes
      code: `import { fooFallbackSchema } from './schemas.js'
`,
      errors: [{ messageId: 'deadFallbackSchema' }],
      output: `
`,
    },
    {
      // a comment inside the dropped options goes with them, unreported
      code: `parseReq(req, schema, {
  // logOnly until the clients send a string
  logOnly: true,
})
`,
      errors: [{ messageId: 'unexpectedOptions' }],
      output: `parseReq(req, schema)
`,
    },
    {
      // a rollout note on a hand-written check: reported once, left for a human
      code: `function updateDoc(req, res) {
  const { body } = parseReq(req, updateDocSchema)
  // Rollout-temporary fallback (validation on the fallback schema); delete
  // when this route's REQ_VALIDATION_MODE instrumentation is removed.
  if (!Array.isArray(body.lines)) {
    return res.sendStatus(400)
  }
}
`,
      errors: [{ messageId: 'rolloutComment', line: 3 }],
    },
    {
      // a comment that names an option
      code: `function revoke(body) {
  // guards against logOnly mode returning the raw body
  if (typeof body.token !== 'string') return
}
`,
      errors: [{ messageId: 'rolloutComment', line: 2 }],
    },
    {
      // switching the mode in tests, plain and as a member call
      code: `beforeEach(function () {
  setReqValidationModeForTests('log')
})
afterEach(function () {
  ValidationTools.setReqValidationModeForTests(null)
})
`,
      errors: [
        {
          messageId: 'modeForTests',
          data: { callee: 'setReqValidationModeForTests' },
          line: 2,
        },
        { messageId: 'modeForTests', line: 5 },
      ],
    },
  ],
})

ruleTester.run('require-mongo-connection-close', requireMongoConnectionClose, {
  valid: [
    {
      // no mongo import at all
      code: `import { expect } from 'vitest'`,
    },
    {
      // closeConnectionForTests imported alongside connectionPromise
      code: `import { connectionPromise, closeConnectionForTests } from '../../../../app/src/infrastructure/mongodb.mjs'`,
    },
    {
      // closeConnectionForTests imported alongside waitForDb (a different
      // named export that still triggers the same module-level connect())
      code: `import { waitForDb, closeConnectionForTests } from '../../../../app/src/infrastructure/mongodb.mjs'`,
    },
    {
      // bare package import (the real driver, not the app's own module)
      code: `import mongodb from 'mongodb-legacy'`,
    },
  ],
  invalid: [
    {
      code: `import { connectionPromise } from '../../../../app/src/infrastructure/mongodb.mjs'`,
      errors: 1,
    },
    {
      // waitForDb also triggers the connect() side effect
      code: `import { waitForDb } from '../../../../app/src/infrastructure/mongodb.mjs'`,
      errors: 1,
    },
    {
      code: `import { db } from '../../../app/js/mongodb.mjs'`,
      errors: 1,
    },
  ],
})

jsonRuleTester.run('no-plural-suffix-in-locales', noPluralSuffixInLocales, {
  valid: [
    { code: '{ "n_items_one": "1 item", "n_items_other": "__count__ items" }' },
    { code: '{ "plural": "Plural" }' },
  ],
  invalid: [
    {
      code: '{ "n_items": "1 item", "n_items_plural": "__count__ items" }',
      errors: [{ messageId: 'pluralSuffix' }],
    },
  ],
})
