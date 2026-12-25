import 'bull'

// bull defines Queue#disconnect() (lib/queue.js) but @types/bull does not
// declare it.
declare module 'bull' {
   
  interface Queue<_T = any> {
    disconnect(): Promise<void>
  }
}
