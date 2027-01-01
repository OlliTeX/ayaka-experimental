const SUITE = new Set(['describe', 'context'])
const TEST = new Set(['it', 'specify'])

/**
 * Allow a single top-level suite per Cypress e2e spec file.
 *
 * Every test lives inside that one `describe()`: a second top-level suite
 * moves into its own spec file or nests under the first, and a top-level
 * `it()` moves inside the suite.
 */
module.exports = {
  meta: {
    type: 'suggestion',
    docs: {
      description: 'Require exactly one top-level describe() per spec file',
    },
    schema: [],
    messages: {
      extraSuite:
        'Spec files hold one top-level suite. Move this suite into its own spec file or nest it under the first one.',
      topLevelTest:
        'Spec files hold one top-level suite. Move this test inside it.',
    },
  },
  create(context) {
    function mochaGlobalName(node) {
      let callee = node.callee
      if (
        callee.type === 'MemberExpression' &&
        !callee.computed &&
        ['only', 'skip'].includes(callee.property.name)
      ) {
        callee = callee.object
      }
      if (callee.type !== 'Identifier') return
      const variable = context.sourceCode
        .getScope(node)
        .references.find(ref => ref.identifier === callee)?.resolved
      if (variable && variable.defs.length > 0) return
      return callee.name
    }

    return {
      Program(program) {
        let seenSuite = false
        for (const statement of program.body) {
          if (
            statement.type !== 'ExpressionStatement' ||
            statement.expression.type !== 'CallExpression'
          ) {
            continue
          }
          const name = mochaGlobalName(statement.expression)
          if (SUITE.has(name)) {
            if (seenSuite) {
              context.report({ node: statement, messageId: 'extraSuite' })
            }
            seenSuite = true
          } else if (TEST.has(name)) {
            context.report({ node: statement, messageId: 'topLevelTest' })
          }
        }
      },
    }
  },
}
