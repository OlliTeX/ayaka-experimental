export default {
  name: 'exclaim',
  hooks: {
    greet: value => `${value}!`,
    count: async value => value * 2,
    record: async context => {
      await new Promise(resolve => setImmediate(resolve))
      context.seen.push('exclaim')
    },
  },
}
