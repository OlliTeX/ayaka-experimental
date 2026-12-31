import { defineConfig, ViteUserConfig } from 'vitest/config'

let reporterOptions: ViteUserConfig['test'] = {}
if (process.env.CI) {
  reporterOptions = {
    reporters: [
      'default',
      [
        'junit',
        {
          classnameTemplate: `Unit tests.{filename}`,
        },
      ],
    ],
    outputFile: `${process.env.CI_REPORTS_DIR || 'reports'}/junit-vitest-unit.xml`,
  }
}
export default defineConfig({
  test: {
    include: ['test/unit/**/*.test.{js,ts}'],
    setupFiles: ['./test/setup.ts'],
    isolate: false,
    retry: parseInt(process.env.RETRIES || '0', 10),
    ...reporterOptions,
  },
})
