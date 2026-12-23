// TODO: This file was created by bulk-decaffeinate.
// Sanity-check the conversion and remove this comment.
/*
 * decaffeinate suggestions:
 * DS207: Consider shorter variations of null checks
 * Full docs: https://github.com/decaffeinate/decaffeinate/blob/master/docs/suggestions.md
 */
// Enforced since 2026-12-23 (owner item F): sandboxed compiles only. The
// non-sandboxed LocalCommandRunner path has been removed.
const CommandRunner = (await import('./DockerRunner.mjs')).default

export default CommandRunner
