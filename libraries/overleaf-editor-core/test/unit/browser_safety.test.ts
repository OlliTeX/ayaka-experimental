import { readFile } from 'node:fs/promises'
import { isBuiltin } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, describe, it } from 'vitest'

const INDEX = fileURLToPath(new URL('../../index.ts', import.meta.url))

/** Every `from '...'` and bare `import '...'` in a module's source. */
function importsIn(source: string): string[] {
  const specifiers = []
  const pattern = /(?:from|import)\s*['"]([^'"]+)['"]/g
  let match
  while ((match = pattern.exec(source)) !== null) {
    specifiers.push(match[1])
  }
  return specifiers
}

/**
 * Follow the imports from `index.ts`, answering how each module naming a Node
 * builtin was reached.
 */
async function nodeImportsReachableFromIndex(): Promise<string[]> {
  const found = []
  const seen = new Set<string>()
  const queue = [{ file: INDEX, through: ['index.ts'] }]
  while (queue.length > 0) {
    const { file, through } = queue.shift()!
    if (seen.has(file)) continue
    seen.add(file)
    for (const specifier of importsIn(await readFile(file, 'utf8'))) {
      if (isBuiltin(specifier)) {
        found.push(`${specifier} via ${through.join(' -> ')}`)
      }
      if (!specifier.startsWith('.')) continue
      queue.push({
        file: resolve(dirname(file), specifier),
        through: [...through, specifier],
      })
    }
  }
  return found
}

describe('what the package index pulls in', function () {
  it('should reach no Node builtin', async function () {
    // editor-core is bundled for the browser, where `node:fs` and the rest are
    // not a missing polyfill but a build that fails outright. The modules that
    // need them are deep imported by the services that run in Node.
    expect(await nodeImportsReachableFromIndex()).to.deep.equal([])
  })
})
