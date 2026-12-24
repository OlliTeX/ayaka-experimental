import Settings from '@overleaf/settings'
import Client from './helpers/Client.js'
import ClsiApp from './helpers/ClsiApp.js'
import { expect } from 'chai'

// This request sends no compileGroup, so it runs in the default group. A
// dedicated group is not an option here: compileGroup is a closed enum in
// libraries/validation-tools/zodHelpers.js, so anything outside it is rejected
// with a 400 before the compile starts.
const DEFAULT_COMPILE_GROUP = ''

describe('Compile exceeding the container memory limit', function () {
  before(async function () {
    // Squeeze the container well below what latexmk needs, so the kernel
    // OOM-kills it rather than letting it exhaust the host.
    // Not docker's 6 MiB minimum: there the container's init process is
    // sometimes OOM-killed while docker starts it, and the compile fails with a
    // 500 ("container init was OOM-killed") instead of being terminated.
    const memoryLimit = 8 * 1024 * 1024
    this.originalConfig =
      Settings.clsi.docker.compileGroupConfig[DEFAULT_COMPILE_GROUP]
    Settings.clsi.docker.compileGroupConfig[DEFAULT_COMPILE_GROUP] = {
      ...this.originalConfig,
      'HostConfig.Memory': memoryLimit,
      'HostConfig.MemorySwap': memoryLimit, // the same: no swap
    }

    this.request = {
      resources: [
        {
          path: 'main.tex',
          content: `\
\\documentclass{article}
\\begin{document}
Hello world
\\end{document}\
`,
        },
      ],
    }
    this.project_id = Client.randomId()
    await ClsiApp.ensureRunning()
    this.body = await Client.compile(this.project_id, this.request)
  })

  after(function () {
    if (this.originalConfig) {
      Settings.clsi.docker.compileGroupConfig[DEFAULT_COMPILE_GROUP] =
        this.originalConfig
    } else {
      delete Settings.clsi.docker.compileGroupConfig[DEFAULT_COMPILE_GROUP]
    }
  })

  it('should return a terminated status', function () {
    expect(this.body.compile.status).to.equal('terminated')
  })

  it('should not return a pdf', function () {
    const outputFilePaths = this.body.compile.outputFiles.map(x => x.path)
    expect(outputFilePaths).to.not.include('output.pdf')
  })
})
