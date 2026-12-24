// Optional extensions of the compile pipeline, listed by name in the
// `clsiModules` setting (CLSI_MODULES, space separated): module <name> is
// modules/<name>/index.js.  The pipeline computes its normal result and
// passes it through `apply` (or `applySync` where the caller is synchronous);
// each loaded module may replace or augment it in its handler for that hook,
// and with no module loaded the value comes back unchanged.  A module is an
// object { name, hooks: { <hook>: (value, context) => value } }.
//
// Hooks, with the value passed through and the context:
//   compileRequest          parsed request; { options } the raw compile
//                           options (RequestParser)
//   compileImage            the image to compile on and the environment that
//                           image needs, { imageName, env }; { request }
//   compileEnvironment      environment of the compile process; { request,
//                           compileDir }
//   containerEnvironment (sync) environment of a Docker compile container,
//                           once DockerRunner has merged in its settings and
//                           set PATH; { image }
//   containerOptions (sync) the container's create options, before the
//                           compile group's overrides; { env }
//   latexOptions            options for LatexRunner.runLatex; { request, env }
//   latexCommand   (sync)   the command to run; { mainFile, options }
//   latexRunCounts (sync)   { runs, failed } counted from the run's output;
//                           { options, output }
//   latexLogDirectory (sync) where stdout/stderr are recorded, the compile dir
//                           or a directory beneath it; { options }
//   computedCompileDir      directory the output files are collected from
//                           after the run (the compile dir itself unless a
//                           module redirected the run); { request, stats,
//                           compileName } (compileName: the per-compile key
//                           of the CLSI's own cache dir and output dir)
//   outputFilesSaved        the build's output file list, once the files are
//                           saved in the build dir; { request, stats,
//                           buildId, buildDir } (buildDir: the CLSI's own
//                           directory for the build, never mounted)
//   compileCacheOptions (sync) compile options recorded with a build in the
//                           CLSI cache, or null to leave the build out of
//                           the cache (handlers pass null on); { request }
//   shouldDeleteOutputFile (sync) whether the resource sync deletes a file
//                           left from the last compile; { path }
//   syncFromCodePositions   PDF positions for a source position; { directory,
//                           viewPositions, logContext } (viewPositions: async
//                           pdfName => the source position's positions in
//                           that PDF of the build)
//   syncFromPdfFile         the PDF a sync-from-PDF request resolves against;
//                           { directory, page }
// Notifications, run with `notify` (or `notifySync`), are for side effects:
// their handlers take only the context and return nothing, and an error they
// throw is logged without failing the step they report on.
//   init                    once, when the CLSI starts; {}
//   compileStarting         a compile's sources are on disk and its run is
//                           next, under the compile dir lock; { request,
//                           compileDir, compileName }
//   latexRunFinished (sync) a run that completed, before its runs are
//                           counted; { options, output, stats, timings }
//   compileMetrics          a compile's metrics, unless its request is
//                           excluded from them; { request, stats, timings,
//                           status, compileName }
//   compileDirRemoved       a project's compile dir was removed;
//                           { compileName }
// A module may also declare `optionsSchema`, a zod shape for the compile
// options it reads.  schemas.js adds the merged shapes of the loaded modules
// to the strict compile options schema, so a CLSI without the module rejects
// its options.  And it may declare `requires`, the names of the modules whose
// hooks it relies on having run first: they have to be listed before it.
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import Path from 'node:path'
import { pathToFileURL } from 'node:url'

const MODULES_DIR = Path.resolve(import.meta.dirname, '../../modules')

const modules = []
for (const name of Settings.clsiModules || []) {
  const file = Path.join(MODULES_DIR, name, 'index.js')
  modules.push((await import(pathToFileURL(file).href)).default)
}
_checkRequires(modules)
const optionsSchemaShape = {}
for (const module of modules) {
  for (const [key, schema] of Object.entries(module.optionsSchema || {})) {
    if (key in optionsSchemaShape) {
      throw new Error(
        `module ${module.name}: option ${key} is already declared`
      )
    }
    optionsSchemaShape[key] = schema
  }
}
logger.debug(
  { modules: modules.map(m => m.name) },
  'selecting compile pipeline modules for clsi'
)

function _checkRequires(modules) {
  modules.forEach((module, i) => {
    for (const required of module.requires || []) {
      if (!modules.slice(0, i).some(m => m.name === required)) {
        throw new Error(
          `module ${module.name}: requires module ${required} to be listed before it`
        )
      }
    }
  })
}

function _checkSync(module, hook, result) {
  if (result instanceof Promise) {
    // the rejection will never be awaited: mark it handled so it does
    // not also surface as an unhandled rejection
    result.catch(() => {})
    throw new Error(`module ${module.name}: hook ${hook} must be synchronous`)
  }
}

function applySync(hook, value, context = {}) {
  for (const module of modules) {
    const handler = module.hooks?.[hook]
    if (handler) {
      value = handler(value, context)
      _checkSync(module, hook, value)
    }
  }
  return value
}

async function apply(hook, value, context = {}) {
  for (const module of modules) {
    const handler = module.hooks?.[hook]
    if (handler) {
      value = await handler(value, context)
    }
  }
  return value
}

// A notification is a side effect of a step that has already happened, so a
// failing handler is logged and does not fail the step or skip the handlers
// of the other modules.
async function notify(hook, context = {}) {
  for (const module of modules) {
    try {
      await module.hooks?.[hook]?.(context)
    } catch (err) {
      logger.error({ err, module: module.name, hook }, 'module hook failed')
    }
  }
}

function notifySync(hook, context = {}) {
  for (const module of modules) {
    const handler = module.hooks?.[hook]
    if (!handler) continue
    let result
    try {
      result = handler(context)
    } catch (err) {
      logger.error({ err, module: module.name, hook }, 'module hook failed')
      continue
    }
    _checkSync(module, hook, result)
  }
}

export default {
  apply,
  applySync,
  notify,
  notifySync,
  modules,
  optionsSchemaShape,
  _checkRequires,
}
