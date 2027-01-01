const LABEL_ATTRIBUTES = ['aria-label', 'accessibilityLabel']

function getAttribute(element, names) {
  return element.openingElement.attributes.find(
    attr => attr.type === 'JSXAttribute' && names.includes(attr.name.name)
  )
}

function getValueText(sourceCode, attribute) {
  const value =
    attribute.value?.type === 'JSXExpressionContainer'
      ? attribute.value.expression
      : attribute.value
  if (!value) {
    return
  }
  if (value.type === 'Literal' && typeof value.value === 'string') {
    return JSON.stringify(value.value)
  }
  if (value.type === 'TemplateLiteral' && value.expressions.length === 0) {
    return JSON.stringify(value.quasis[0].value.cooked)
  }
  return sourceCode.getText(value)
}

function getBranches(expression) {
  switch (expression.type) {
    case 'JSXElement':
      return [expression]
    case 'ConditionalExpression':
      return [
        ...getBranches(expression.consequent),
        ...getBranches(expression.alternate),
      ]
    case 'LogicalExpression':
      return getBranches(expression.right)
    default:
      return []
  }
}

function getTriggers(node) {
  return node.children.flatMap(child => {
    if (child.type === 'JSXElement') {
      return [child]
    }
    if (child.type === 'JSXExpressionContainer') {
      return getBranches(child.expression)
    }
    return []
  })
}

module.exports = {
  meta: {
    type: 'problem',
    fixable: null,
    docs: {
      description:
        'Prefer the tooltip prop of OLIconButton, and type="label" over repeating the tooltip text as an aria-label',
    },
    schema: [],
  },
  create(context) {
    const sourceCode = context.sourceCode

    return {
      'JSXElement[openingElement.name.name="OLTooltip"]'(node) {
        const description = getAttribute(node, ['description'])
        const descriptionText =
          description && getValueText(sourceCode, description)

        for (const trigger of getTriggers(node)) {
          if (trigger.openingElement.name.name === 'OLIconButton') {
            context.report({
              node: trigger,
              message:
                'Use the tooltip prop of OLIconButton instead of wrapping it in OLTooltip',
            })
            continue
          }

          const label = getAttribute(trigger, LABEL_ATTRIBUTES)
          if (
            !label ||
            !descriptionText ||
            descriptionText !== getValueText(sourceCode, label)
          ) {
            continue
          }

          context.report({
            node: label,
            message: getAttribute(node, ['type'])
              ? 'The tooltip text repeats this label. Remove it, or set type="label" only where the tooltip names its trigger'
              : 'The tooltip text repeats this label. Use type="label" on the OLTooltip and remove the label from the trigger',
          })
        }
      },
    }
  },
}
