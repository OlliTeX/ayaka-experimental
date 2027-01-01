/**
 * Require test files that connect to web's own `mongodb.mjs`
 * infrastructure module to also import `closeConnectionForTests` from the
 * same module.
 *
 */
const CONNECTION_MODULE = /\/mongodb\.mjs$/

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require files that import from the mongodb.mjs infrastructure module to also import closeConnectionForTests from it, so test code can close the connection rather than leaking into the next test file.',
      category: 'Best Practices',
      recommended: false,
      url: '',
    },
    schema: [],
    messages: {
      missingClose:
        "This file imports from '{{source}}', which opens a real MongoDB connection. Also import `closeConnectionForTests` from the same module and ensure it is called from an afterAll, so the connection is closed instead of leaking into the next test file.",
    },
  },
  create(context) {
    let connectionImportNode = null
    let hasCloseImport = false

    return {
      ImportDeclaration(node) {
        const source = node.source.value
        if (typeof source !== 'string' || !source.startsWith('.')) {
          return
        }
        if (!CONNECTION_MODULE.test(source)) {
          return
        }

        if (!connectionImportNode) {
          connectionImportNode = node
        }

        if (
          node.specifiers.some(
            specifier =>
              specifier.type === 'ImportSpecifier' &&
              specifier.imported.name === 'closeConnectionForTests'
          )
        ) {
          hasCloseImport = true
        }
      },
      'Program:exit'() {
        if (connectionImportNode && !hasCloseImport) {
          context.report({
            node: connectionImportNode,
            messageId: 'missingClose',
            data: { source: connectionImportNode.source.value },
          })
        }
      },
    }
  },
}
