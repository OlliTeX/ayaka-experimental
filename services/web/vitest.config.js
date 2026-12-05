const { defineConfig } = require('vitest/config')
const path = require('node:path')

// Mirror the tsconfig.json "paths" aliases so unit tests that import the
// frontend source via @/, @shared/, @modules/, @wf/, etc. resolve under vitest
// (webpack resolves them via resolve.tsconfig; vitest/vite needs explicit
// aliases). Regex find patterns keep the prefixes unambiguous: /^@\// only
// matches '@/…' and never '@shared/…' or '@overleaf/…' (those resolve via PnP).
const tsconfigAlias = [
  { find: /^@wf-tests\//, replacement: path.resolve(__dirname, 'modules/writefull/frontend/js/integration/tests') + '/' },
  { find: /^@wf\//, replacement: path.resolve(__dirname, 'modules/writefull/frontend/js/integration/src') + '/' },
  { find: /^@shared\//, replacement: path.resolve(__dirname, 'shared') + '/' },
  { find: /^@modules\//, replacement: path.resolve(__dirname, 'modules') + '/' },
  { find: /^@ol-storybook\//, replacement: path.resolve(__dirname, '.storybook') + '/' },
  { find: /^@ol-types\//, replacement: path.resolve(__dirname, 'types') + '/' },
  { find: /^@\//, replacement: path.resolve(__dirname, 'frontend/js') + '/' },
]

const COVERAGE_ENABLED = process.env.COVERAGE_UNIT_TESTS === 'true'

let reporterOptions = {}
if (process.env.CI && process.env.JUNIT_ROOT_SUITE_NAME) {
  reporterOptions = {
    maxWorkers: '50%',
    reporters: [
      'default',
      [
        'junit',
        {
          classnameTemplate: `${process.env.JUNIT_ROOT_SUITE_NAME}.{filename}`,
        },
      ],
    ],
    outputFile: 'data/reports/junit-vitest.xml',
  }
}

module.exports = defineConfig({
  resolve: {
    alias: tsconfigAlias,
  },
  test: {
    setupFiles: ['./test/unit/bootstrap.mjs'],
    globals: false,
    isolate: false,
    passWithNoTests: true, // in case there are no tests from one project or other in a module
    testNamePattern: process.env.TEST_NAME_PATTERN || undefined,
    projects: [
      {
        extends: true,
        test: {
          name: 'Parallel',
          include: [
            'modules/*/test/unit/**/*.test.mjs',
            'test/unit/src/**/*.test.mjs',
          ],
          sequence: {
            groupOrder: 2,
          },
          exclude: ['**/*.sequential.test.mjs'],
          fileParallelism: true,
        },
      },
      {
        extends: true,
        test: {
          name: 'Sequential',
          sequence: {
            groupOrder: 1,
          },
          include: [
            'modules/*/test/unit/**/*.sequential.test.mjs',
            'test/unit/src/**/*.sequential.test.mjs',
          ],
          fileParallelism: false,
        },
      },
    ],
    ...reporterOptions,
    hookTimeout: process.env.CI ? 20_000 : 10_000,
    coverage: {
      enabled: COVERAGE_ENABLED,
      // Add 'sequential' / 'parallel' to the folder
      reportsDirectory: `data/coverage/esm-unit-${(process.env.JUNIT_ROOT_SUITE_NAME || 'all').split(' ').pop()}`,
      include: [
        'app.mjs',
        'app/**/*.{js,mjs}',
        'modules/*/index.mjs',
        'modules/*/app/src/**/*.{js,mjs}',
      ],
      exclude: ['app/src/Features/Metadata/packageMapping.mjs'],
      provider: 'istanbul',
      reporters: ['console-details', 'clover'],
      all: true,
    },
  },
})
