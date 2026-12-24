/**
 * A node-style callback, in the shape util.promisify keys its overloads on.
 *
 * Annotating a callback-style function's last parameter with this is what lets
 * `promisify(fn)` resolve to the overload that keeps the function's arity and
 * result type, rather than degrading to a zero-argument one that a TypeScript
 * caller cannot pass any arguments to.
 */
// eslint-disable-next-line no-unused-vars
declare type Callback<TResult = void> = (err: any, result: TResult) => void
