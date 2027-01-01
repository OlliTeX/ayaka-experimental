const pkg = require('./package.json')

module.exports = {
  meta: {
    name: pkg.name,
    version: pkg.version,
  },
  rules: {
    'no-unnecessary-trans': require('./no-unnecessary-trans'),
    'prefer-kebab-url': require('./prefer-kebab-url'),
    'should-unescape-trans': require('./should-unescape-trans'),
    'no-generated-editor-themes': require('./no-generated-editor-themes'),
    'require-script-runner': require('./require-script-runner'),
    'require-vi-doMock-valid-path': require('./require-vi-doMock-valid-path'),
    'require-loading-label': require('./require-loading-label'),
    'prefer-tooltip-label': require('./prefer-tooltip-label'),
    'require-rel-for-docs-links': require('./require-rel-for-docs-links'),
    'require-cio-snake-case-properties': require('./require-cio-snake-case-properties'),
    'no-throw-in-callback': require('./no-throw-in-callback'),
    'no-raw-req-access': require('./no-raw-req-access'),
    'no-consecutive-spaces-in-locales': require('./no-consecutive-spaces-in-locales'),
    'no-straight-apostrophes-in-locales': require('./no-straight-apostrophes-in-locales'),
    'french-typography-in-locales': require('./french-typography-in-locales'),
    'sorted-keys-in-locales': require('./sorted-keys-in-locales'),
    'locale-variables-match-en': require('./locale-variables-match-en'),
    'no-orphan-locale-keys': require('./no-orphan-locale-keys'),
    'no-plural-suffix-in-locales': require('./no-plural-suffix-in-locales'),
    'no-mocha-before': require('./no-mocha-before'),
    'one-suite-per-spec': require('./one-suite-per-spec'),
    'no-parse-req-options': require('./no-parse-req-options'),
    'require-mongo-connection-close': require('./require-mongo-connection-close'),
  },
}
