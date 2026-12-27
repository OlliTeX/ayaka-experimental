/**
 * Polyfills for web platform APIs that pdf.js v6 uses without a fallback and
 * that core-js can't provide. Firefox 115 ESR (supported until March 2027)
 * lacks all of them.
 *
 * `Blob.prototype.bytes` and `Response.prototype.bytes` shipped in Firefox 133
 * and Chrome 132. pdf.js uses them to load CMaps, standard fonts and wasm
 * modules on both the main thread and the worker.
 *
 * pdf.js ships the same shims in its `legacy` build.
 */

if (typeof Blob !== 'undefined' && typeof Blob.prototype.bytes !== 'function') {
  Blob.prototype.bytes = async function () {
    return new Uint8Array(await this.arrayBuffer())
  }
}

if (
  typeof Response !== 'undefined' &&
  typeof Response.prototype.bytes !== 'function'
) {
  Response.prototype.bytes = async function () {
    return new Uint8Array(await this.arrayBuffer())
  }
}

export default null // show that this is a module
