export default {
  name: 'upper',
  hooks: {
    greet: (value, context) => `${value.toUpperCase()}${context.suffix || ''}`,
    count: value => value + 1,
    badSync: async value => value,
    badSyncRejects: async () => {
      throw new Error('rejected')
    },
    record: context => {
      context.seen.push('upper')
    },
  },
}
