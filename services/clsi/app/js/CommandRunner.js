// TODO: This file was created by bulk-decaffeinate.
// Sanity-check the conversion and remove this comment.
/*
 * decaffeinate suggestions:
 * DS207: Consider shorter variations of null checks
 * Full docs: https://github.com/decaffeinate/decaffeinate/blob/master/docs/suggestions.md
 */
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
let commandRunnerPath

// Keep the fork's sandbox-only default while allowing deployments to select
// the upstream local runner explicitly. The DockerRunner file uses the fork's
// .mjs extension.
if ((Settings.clsi != null ? Settings.clsi.dockerRunner : undefined) === true) {
  commandRunnerPath = './DockerRunner.mjs'
} else {
  commandRunnerPath = './LocalCommandRunner.js'
}
logger.debug({ commandRunnerPath }, 'selecting command runner for clsi')
const CommandRunner = (await import(commandRunnerPath)).default

export default CommandRunner
