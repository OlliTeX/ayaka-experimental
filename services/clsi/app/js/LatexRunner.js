import Path from 'node:path'
import { promisify } from 'node:util'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import CommandRunner from './CommandRunner.js'
import LatexMetrics from './LatexMetrics.js'
import fs from 'node:fs'
import Modules from './Modules.js'
import SafeReader from './SafeReader.js'

const { addLatexMkMetrics } = LatexMetrics

const ProcessTable = {} // table of currently running jobs (pids or docker container names)

const TIME_V_METRICS = [
  ['cpu-percent', /Percent of CPU this job got: (\d+)/m],
  ['cpu-time', /User time.*: (\d+.\d+)/m],
  ['sys-time', /System time.*: (\d+.\d+)/m],
  ['max-rss', /Maximum resident set size.*: (\d+)/m],
]

const COMPILER_FLAGS = {
  latex: '-pdfdvi',
  lualatex: '-lualatex',
  pdflatex: '-pdf',
  xelatex: '-xelatex',
}

function runLatex(projectId, options, callback) {
  const {
    directory,
    mainFile,
    image,
    environment,
    flags,
    compileGroup,
    stopOnFirstError,
    stats,
    timings,
  } = options
  const compiler = options.compiler || 'pdflatex'
  const timeout = options.timeout || 60000 // milliseconds

  logger.debug(
    {
      directory,
      compiler,
      timeout,
      mainFile,
      environment,
      flags,
      compileGroup,
      stopOnFirstError,
    },
    'starting compile'
  )

  let command
  try {
    command = _buildLatexCommand(mainFile, {
      compiler,
      stopOnFirstError,
      flags,
    })
    command = Modules.applySync('latexCommand', command, {
      mainFile,
      options: { ...options, compiler },
    })
  } catch (err) {
    return callback(err)
  }

  const id = `${projectId}` // record running project under this id

  ProcessTable[id] = CommandRunner.run(
    projectId,
    command,
    directory,
    image,
    timeout,
    environment,
    compileGroup,
    null,
    function (error, output) {
      delete ProcessTable[id]
      if (error) {
        return callback(error)
      }
      if (stats.latexmk) {
        try {
          addLatexMkMetrics(output, stats, timings)
        } catch (err) {
          logger.error({ err, projectId }, 'error adding latexmk metrics')
        }
      }
      try {
        Modules.notifySync('latexRunFinished', {
          options,
          output,
          stats,
          timings,
        })
      } catch (err) {
        return callback(err)
      }
      // number of latex runs and whether there were errors
      let runs =
        output?.stdout?.match(/^Run number \d+ of .*latex/gm)?.length || // TeXLive 2022 and later
        output?.stderr?.match(/^Run number \d+ of .*latex/gm)?.length || // TeXLive 2021 and earlier
        0
      // Fork delta (re-applied over upstream 6.4.1): trust the exit code
      // when the runner reports one; fall back to the latexmk log marker.
      let failed =
        output?.exitCode != null
          ? Number(output.exitCode !== 0)
          : Number(output?.stdout?.match(/^Latexmk: Errors/m) != null)
      try {
        ;({ runs, failed } = Modules.applySync(
          'latexRunCounts',
          { runs, failed },
          { options, output }
        ))
      } catch (err) {
        return callback(err)
      }
      // counters from latexmk output
      stats['latexmk-errors'] = failed
      stats['latex-runs'] = runs
      stats['latex-runs-with-errors'] = failed ? runs : 0
      stats[`latex-runs-${runs}`] = 1
      stats[`latex-runs-with-errors-${runs}`] = failed ? 1 : 0
      // timing information from /usr/bin/time
      const stderr = (output && output.stderr) || ''
      if (stderr.includes('Command being timed:')) {
        // Add metrics for runs with `$ time -v ...`
        for (const [timing, matcher] of TIME_V_METRICS) {
          const match = stderr.match(matcher)
          if (match) {
            timings[timing] = parseFloat(match[1])
          }
        }
      }
      // record output files
      let logDirectory
      try {
        logDirectory = Modules.applySync('latexLogDirectory', directory, {
          options,
        })
      } catch (err) {
        return callback(err)
      }
      _writeLogOutput(projectId, directory, logDirectory, output, () => {
        if (!failed) return callback(error, output)
        // The next compile deletes the PDF and log. Discard failed latexmk
        // state so it cannot skip regenerating them.
        // (port of yu-i-i/overleaf-cep 3bbcb9f113c4cd7c6eafe65280ab9e5c82cae1b7)
        const file = Path.join(directory, 'output.fdb_latexmk')
        fs.unlink(file, err => {
          if (err && err.code !== 'ENOENT') {
            logger.warn(
              { err, projectId, file },
              'error removing failed latexmk database'
            )
          }
          callback(error, output)
        })
      })
    }
  )
}

// `logDirectory` is the compile dir or, if a module moved the logs, a
// directory beneath it that the compile may have replaced with a symlink:
// the logs are only written if it is a real directory
function _writeLogOutput(
  projectId,
  compileDir,
  logDirectory,
  output,
  callback
) {
  if (!output) {
    return callback()
  }
  // internal method for writing non-empty log files
  function _writeFile(name, content, cb) {
    if (content && content.length > 0) {
      const relPath = Path.join(Path.relative(compileDir, logDirectory), name)
      SafeReader.resolveBeneath(compileDir, relPath, (err, file) => {
        if (err) {
          logger.error({ err, projectId, relPath }, 'error writing log file')
          return cb()
        }
        if (file === null) {
          logger.warn(
            { projectId, logDirectory },
            'log directory is not a real directory, not writing log file'
          )
          return cb()
        }
        fs.unlink(file, () => {
          fs.writeFile(file, content, { flag: 'wx' }, err => {
            if (err) {
              // don't fail on error
              logger.error({ err, projectId, file }, 'error writing log file')
            }
            cb()
          })
        })
      })
    } else {
      cb()
    }
  }
  // write stdout and stderr, ignoring errors
  _writeFile('output.stdout', output.stdout, () => {
    _writeFile('output.stderr', output.stderr, () => {
      callback()
    })
  })
}

function isRunning(projectId) {
  const id = `${projectId}`
  return ProcessTable[id] != null
}

function killLatex(projectId, callback) {
  const id = `${projectId}`
  logger.debug({ id }, 'killing running compile')
  if (!isRunning(projectId)) {
    logger.warn({ id }, 'no such project to kill')
    callback(null)
  } else {
    CommandRunner.kill(ProcessTable[id], callback)
  }
}

function _buildLatexCommand(mainFile, opts = {}) {
  const command = []

  if (Settings.clsi?.strace) {
    command.push('strace', '-o', 'strace', '-ff')
  }

  if (Settings.clsi?.latexmkCommandPrefix) {
    command.push(...Settings.clsi.latexmkCommandPrefix)
  }

  // Basic command and flags
  command.push(
    'latexmk',
    '-cd',
    '-jobname=output',
    '-auxdir=$COMPILE_DIR',
    '-outdir=$COMPILE_DIR',
    '-synctex=1',
    '-interaction=batchmode',
    '-time'
  )

  // Stop on first error option
  if (opts.stopOnFirstError) {
    command.push('-halt-on-error')
  } else {
    // Run all passes despite errors
    command.push('-f')
  }

  // Extra flags
  if (opts.flags) {
    command.push(...opts.flags)
  }

  // TeX Engine selection
  const compilerFlag = COMPILER_FLAGS[opts.compiler]
  if (compilerFlag) {
    command.push(compilerFlag)
  } else {
    throw new Error(`unknown compiler: ${opts.compiler}`)
  }

  // We want to run latexmk on the tex file which we will automatically
  // generate from the Rtex/Rmd/md file.
  mainFile = mainFile.replace(/\.(Rtex|md|Rmd|Rnw)$/, '.tex')
  command.push(Path.join('$COMPILE_DIR', mainFile))

  return command
}

export default {
  isRunning,
  runLatex,
  killLatex,
  promises: {
    runLatex: promisify(runLatex),
    killLatex: promisify(killLatex),
  },
}
