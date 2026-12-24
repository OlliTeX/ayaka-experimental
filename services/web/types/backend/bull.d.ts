import 'bull'

// bull defines Queue#disconnect() (lib/queue.js) but @types/bull does not
// declare it.
declare module 'bull' {
  // eslint-disable-next-line no-unused-vars
  interface Queue<T = any> {
    disconnect(): Promise<void>
  }
}
