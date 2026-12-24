export default {
  name: 'failing',
  hooks: {
    record: () => {
      throw new Error('failing module')
    },
  },
}
