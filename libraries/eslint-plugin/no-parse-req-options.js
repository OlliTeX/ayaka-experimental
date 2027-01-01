const ROLLOUT_OPTIONS = new Set(['logOnly', 'fallbackSchema', 'logFields'])
// Both names the rollout used: `<route>FallbackSchema` for the schema handed
// to parseReq, and `fallback<Thing>Schema` for the building blocks those were
// assembled from. Nothing is removed on the strength of its name alone -- it
// also has to have no readers left.
const FALLBACK_SCHEMA_NAME_RE = /FallbackSchema$|^fallback[A-Z].*Schema$/
const ROLLOUT_COMMENT_RE =
  /Rollout-temporary|REQ_VALIDATION_MODE|log-only rollout|instrumentation is removed/
// Only ever reported, never swept by a fix, so it can afford to also match a comment that merely names an option.
const ROLLOUT_MENTION_RE = new RegExp(
  `${ROLLOUT_COMMENT_RE.source}|\\b(?:${[...ROLLOUT_OPTIONS].join('|')})\\b`
)
const MODE_FOR_TESTS = 'setReqValidationModeForTests'

/**
 * The start offset of the contiguous run of comment lines immediately above
 * `node` that belongs to the log-only rollout, or null when there is none.
 *
 * "Immediately above" means separated from the node, and from each other, by
 * a single newline: a blank line ends the run, so an unrelated comment
 * further up is never swept in. Within the run only the suffix starting at
 * the first line that names the rollout is returned, so a JSDoc block
 * sitting on top of a rollout note survives.
 */
function rolloutCommentStart(sourceCode, node) {
  const comments = sourceCode.getCommentsBefore(node)
  const run = []
  let expectedEndLine = node.loc.start.line - 1
  for (let i = comments.length - 1; i >= 0; i--) {
    if (comments[i].loc.end.line !== expectedEndLine) break
    run.unshift(comments[i])
    expectedEndLine = comments[i].loc.start.line - 1
  }
  const first = run.findIndex(comment => ROLLOUT_COMMENT_RE.test(comment.value))
  return first === -1 ? null : run[first].range[0]
}

/** Cut a whole argument, together with the comma that separates it. */
function removeArgument(sourceCode, fixer, call, index) {
  const arg = call.arguments[index]
  let end = arg.range[1]
  const next = sourceCode.getTokenAfter(arg)
  // prettier only emits a trailing comma when the call is split over lines
  if (next && next.value === ',') end = next.range[1]
  return fixer.removeRange([call.arguments[index - 1].range[1], end])
}

/** Cut one comma-separated list member, together with its comma. */
function removeListMember(sourceCode, fixer, property) {
  let start = property.range[0]
  let end = property.range[1]
  const next = sourceCode.getTokenAfter(property)
  if (next && next.value === ',') {
    end = next.range[1]
  } else {
    const previous = sourceCode.getTokenBefore(property)
    if (previous && previous.value === ',') start = previous.range[0]
  }
  // A leading comment always sits between the previous comma and the member,
  // so widening the cut to it never leaves a gap.
  const commentStart = rolloutCommentStart(sourceCode, property)
  if (commentStart !== null && commentStart < start) start = commentStart
  return fixer.removeRange([start, end])
}

/** The statement holding a declarator, an `export` included. */
function declarationStatement(declarator) {
  const declaration = declarator.parent
  return declaration.parent.type === 'ExportNamedDeclaration'
    ? declaration.parent
    : declaration
}

/** The range of `node` widened to the rollout comment above it. */
function rangeWithRolloutComment(sourceCode, node) {
  return [rolloutCommentStart(sourceCode, node) ?? node.range[0], node.range[1]]
}

/** Cut a whole statement (or one declarator), plus its rollout comment. */
function removeDeclaration(sourceCode, fixer, declarator) {
  if (declarator.parent.declarations.length > 1) {
    return removeListMember(sourceCode, fixer, declarator)
  }
  return fixer.removeRange(
    rangeWithRolloutComment(sourceCode, declarationStatement(declarator))
  )
}

/**
 * `parseReq()` takes (req, schema). The third parameter only ever carried the
 * REQ_VALIDATION_MODE log-only rollout's options -- `logOnly`,
 * `fallbackSchema` and `logFields` -- which downgraded a schema failure to a
 * log line, a looser pre-refinement schema, or both, while the new schemas
 * were rolled out against production traffic. With the rollout finished and
 * every service enforcing, those options are gone from parseReq and passing
 * one is dead weight that JS would otherwise accept in silence.
 *
 * The autofix drops the argument, then the `*FallbackSchema` declarations, object-literal properties and named imports nothing in the file reads any more. Exported ones go too, whose readers in other files eslint cannot see, so run it over a whole service at once.
 *
 * Without a fix, the rule reports rollout comments that no fix sweeps away, and `setReqValidationModeForTests()` calls: both need a human to tell what else goes with them.
 */
module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow the removed log-only rollout options (logOnly/fallbackSchema/logFields) on parseReq()',
    },
    fixable: 'code',
    schema: [],
    messages: {
      rolloutOption:
        "{{callee}}() no longer takes '{{name}}': the REQ_VALIDATION_MODE log-only rollout is over and every service enforces its schemas. Drop the option and let the schema reject bad input.",
      unexpectedOptions:
        '{{callee}}() takes (req, schema). Remove the third argument; the log-only rollout options it used to carry are gone.',
      deadFallbackSchema:
        "'{{name}}' is a rollout-temporary fallback schema with no readers left. Delete it.",
      rolloutComment:
        'This comment is about the REQ_VALIDATION_MODE log-only rollout, which is over. Remove it, together with any code it explains.',
      modeForTests:
        '{{callee}}() switches the log-only rollout mode, which no longer changes anything. Remove the call, and any test that only covers log mode.',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode
    // Source ranges whose rollout comments a fix already accounts for, now or in a later pass.
    const covered = []

    /** The function name a call goes by, `foo()` or `x.foo()`, or null. */
    function calleeName(node) {
      const callee = node.callee
      if (callee.type === 'Identifier') return callee.name
      if (
        callee.type === 'MemberExpression' &&
        !callee.computed &&
        callee.property.type === 'Identifier'
      ) {
        return callee.property.name
      }
      return null
    }

    /** Remove the unread fallback-schema imports of one import statement. */
    function reportDeadImports(node) {
      const dead = node.specifiers.filter(
        specifier =>
          specifier.type === 'ImportSpecifier' &&
          FALLBACK_SCHEMA_NAME_RE.test(specifier.local.name) &&
          sourceCode.getDeclaredVariables(specifier)[0]?.references.length === 0
      )
      const wholeStatement = dead.length === node.specifiers.length
      for (const specifier of dead) {
        context.report({
          node: specifier.local,
          messageId: 'deadFallbackSchema',
          data: { name: specifier.local.name },
          fix: fixer =>
            wholeStatement
              ? fixer.removeRange(rangeWithRolloutComment(sourceCode, node))
              : removeListMember(sourceCode, fixer, specifier),
        })
      }
    }

    function reportOptions(node, callee) {
      const options = node.arguments[2]
      if (options.type !== 'ObjectExpression' || node.arguments.length > 3) {
        // A forwarded variable or an extra argument: which options reach
        // parseReq is not visible here, so leave the shape to a human.
        context.report({
          node: options,
          messageId: 'unexpectedOptions',
          data: { callee },
        })
        return
      }
      const rollout = options.properties.filter(
        property =>
          property.type === 'Property' &&
          !property.computed &&
          (property.key.type === 'Identifier'
            ? ROLLOUT_OPTIONS.has(property.key.name)
            : property.key.type === 'Literal' &&
              ROLLOUT_OPTIONS.has(property.key.value))
      )
      if (rollout.length === 0) {
        context.report({
          node: options,
          messageId: 'unexpectedOptions',
          data: { callee },
        })
        return
      }
      if (rollout.length === options.properties.length) {
        context.report({
          node: options,
          messageId: 'unexpectedOptions',
          data: { callee },
          fix: fixer => removeArgument(sourceCode, fixer, node, 2),
        })
        return
      }
      // Mixed with something this rule does not recognise: take out only the
      // rollout options and leave the rest for the reporter to look at.
      for (const property of rollout) {
        context.report({
          node: property,
          messageId: 'rolloutOption',
          data: { callee, name: property.key.name ?? property.key.value },
          fix: fixer => removeListMember(sourceCode, fixer, property),
        })
      }
    }

    return {
      CallExpression(node) {
        const callee = calleeName(node)
        if (callee === MODE_FOR_TESTS) {
          context.report({
            node,
            messageId: 'modeForTests',
            data: { callee },
          })
          return
        }
        if (callee !== 'parseReq') return
        if (node.arguments.length < 3) return
        covered.push([
          node.arguments[2].range[0],
          node.arguments.at(-1).range[1],
        ])
        reportOptions(node, callee)
      },
      ImportDeclaration: reportDeadImports,
      VariableDeclarator(node) {
        if (node.id.type !== 'Identifier') return
        if (!FALLBACK_SCHEMA_NAME_RE.test(node.id.name)) return
        covered.push(
          rangeWithRolloutComment(sourceCode, declarationStatement(node))
        )
        const [variable] = sourceCode.getDeclaredVariables(node)
        // `init` references are the declaration writing to itself
        if (
          variable &&
          variable.references.some(reference => !reference.init)
        ) {
          return
        }
        context.report({
          node: node.id,
          messageId: 'deadFallbackSchema',
          data: { name: node.id.name },
          fix: fixer => removeDeclaration(sourceCode, fixer, node),
        })
      },
      Property(node) {
        if (node.parent.type !== 'ObjectExpression') return
        if (node.computed || node.shorthand) return
        const name =
          node.key.type === 'Identifier'
            ? node.key.name
            : node.key.type === 'Literal'
              ? String(node.key.value)
              : null
        if (name === null || !FALLBACK_SCHEMA_NAME_RE.test(name)) return
        covered.push(rangeWithRolloutComment(sourceCode, node))
        context.report({
          node: node.key,
          messageId: 'deadFallbackSchema',
          data: { name },
          fix: fixer => removeListMember(sourceCode, fixer, node),
        })
      },
      'Program:exit'() {
        // A run of `//` lines is one comment to a reader, so it gets one report.
        let reportedLineCommentEnd = -1
        for (const comment of sourceCode.getAllComments()) {
          if (!ROLLOUT_MENTION_RE.test(comment.value)) continue
          if (
            comment.type === 'Line' &&
            comment.loc.start.line === reportedLineCommentEnd + 1
          ) {
            reportedLineCommentEnd = comment.loc.end.line
            continue
          }
          if (
            covered.some(
              ([start, end]) =>
                start <= comment.range[0] && comment.range[1] <= end
            )
          ) {
            continue
          }
          context.report({ loc: comment.loc, messageId: 'rolloutComment' })
          if (comment.type === 'Line') {
            reportedLineCommentEnd = comment.loc.end.line
          }
        }
      },
    }
  },
}
