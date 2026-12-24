/* This function is designed to be impossible to call which makes it useful
 * for exhaustiveness checking in discriminated unions.
 * If we end up with a case we haven't handled, the type checker will
 * catch it at compile time.
 *
 * example usage:
 *
 * type MyUnion = { tag: 'a'; a: number } | { tag: 'b'; b: string }
 * function handleMyUnion(x: MyUnion) {
 *   switch (x.tag) {
 *     case 'a':
 *       // handle case a
 *       break
 *     case 'b':
 *       // handle case b
 *       break
 *     default:
 *       return absurd(x) // if we forgot to handle a case, the type checker will error here
 *   }
 * }
 */
export function absurd<A>(_: never): A {
  throw new Error('Called `absurd` function which should be uncallable')
}
