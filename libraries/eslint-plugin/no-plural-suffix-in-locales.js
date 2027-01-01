// i18next v21+ ignores `_plural` keys: plurals use `_one`, `_other`, etc.

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow the `_plural` key suffix, which i18next no longer reads.',
    },
    schema: [],
    messages: {
      pluralSuffix:
        'i18next ignores "{{key}}". Rename "{{base}}" to "{{base}}_one" and "{{key}}" to "{{base}}_other".',
    },
  },
  create(context) {
    return {
      'Document > Object > Member'(node) {
        const key = node.name.value
        if (!key.endsWith('_plural')) return
        context.report({
          node,
          messageId: 'pluralSuffix',
          data: { key, base: key.slice(0, -'_plural'.length) },
        })
      },
    }
  },
}
