import { expect } from 'chai'
import { spawn } from 'node:child_process'
import net from 'node:net'
import * as ChatClient from './helpers/ChatClient.js'
import * as ChatApp from './helpers/ChatApp.js'

describe('Health check', function () {
  before(async function () {
    await ChatApp.ensureRunning()
  })

  it('should respond to the liveness check', async function () {
    const { response } = await ChatClient.checkHealth()
    expect(response.statusCode).to.equal(200)
  })

  it('should respond to the readiness check', async function () {
    const { response } = await ChatClient.checkStatus()
    expect(response.statusCode).to.equal(200)
  })
})

describe('Health check during shutdown', function () {
  this.timeout(30000)

  let child
  let exited

  afterEach(async function () {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
    }
    if (exited) {
      await exited
    }
  })

  it('fails readiness but keeps liveness healthy until the traffic drains', async function () {
    const port = await new Promise((resolve, reject) => {
      const server = net.createServer()
      server.on('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address()
        server.close(err => (err ? reject(err) : resolve(port)))
      })
    })
    child = spawn(process.execPath, ['app.js'], {
      env: {
        ...process.env,
        LISTEN_ADDRESS: '127.0.0.1',
        PORT: String(port),
        GRACEFUL_SHUTDOWN_DELAY_SECONDS: '2',
        GRACEFUL_SHUTDOWN_TIMEOUT_SECONDS: '2',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', chunk => {
      stderr += chunk.toString()
    })
    exited = new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', (code, signal) => resolve({ code, signal }))
    })

    const url = `http://127.0.0.1:${port}`
    let status
    for (let attempt = 0; attempt < 200; attempt++) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`chat exited during startup: ${stderr}`)
      }
      try {
        status = (await fetch(`${url}/status`)).status
        break
      } catch {
        await new Promise(resolve => setTimeout(resolve, 50))
      }
    }
    expect(status, `chat did not start: ${stderr}`).to.equal(200)

    child.kill('SIGTERM')
    for (let attempt = 0; attempt < 30 && status === 200; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 50))
      status = (await fetch(`${url}/status`)).status
    }
    expect(status).to.equal(503)
    expect((await fetch(`${url}/health_check`)).status).to.equal(200)
    child.kill('SIGTERM')
    expect(await exited).to.deep.equal({ code: 0, signal: null })
  })
})
