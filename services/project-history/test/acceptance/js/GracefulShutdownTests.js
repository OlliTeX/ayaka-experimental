import { expect } from 'chai'
import { spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const APP = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../app.js'
)

// Short enough to keep the test quick, long enough to observe each phase.
const DELAY_SECONDS = 2
const TIMEOUT_SECONDS = 2

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

/**
 * Open a raw TCP connection, so we test that the listener is accepting rather
 * than that a pooled socket still works.
 */
async function canConnect(port) {
  return await new Promise(resolve => {
    const socket = net.connect({ port, host: '127.0.0.1' })
    socket.setTimeout(2000)
    const done = result => {
      socket.destroy()
      resolve(result)
    }
    socket.on('connect', () => done(true))
    socket.on('error', () => done(false))
    socket.on('timeout', () => done(false))
  })
}

async function requestOf(port, pathname) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${pathname}`)
    return {
      status: response.status,
      connection: response.headers.get('connection'),
    }
  } catch {
    return { status: null, connection: null }
  }
}

async function statusOf(port, pathname) {
  return (await requestOf(port, pathname)).status
}

/**
 * Post a body that express.json() rejects, so the response comes from the body
 * parser rather than from a route.
 */
async function postMalformedJson(port, pathname) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${pathname}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"unterminated":',
    })
    return {
      status: response.status,
      connection: response.headers.get('connection'),
    }
  } catch {
    return { status: null, connection: null }
  }
}

const LATE_REQUEST_MESSAGE = 'request received after shutting down'

/** The shutdown warnings the app wrote, parsed back out of its stdout. */
function lateRequestLogs(stdout) {
  return stdout
    .split('\n')
    .filter(line => line.includes(LATE_REQUEST_MESSAGE))
    .map(line => JSON.parse(line))
}

class TestApp {
  constructor(port, child) {
    this.port = port
    this.child = child
    this.stderr = ''
    this.stdout = ''
    this.exitCode = null
    child.stderr.on('data', chunk => {
      this.stderr += chunk.toString()
    })
    child.stdout.on('data', chunk => {
      this.stdout += chunk.toString()
    })
    this.exited = new Promise(resolve => {
      child.on('exit', code => {
        this.exitCode = code
        resolve(code)
      })
    })
  }

  static async start() {
    const port = await getFreePort()
    const child = spawn(process.execPath, [APP], {
      env: {
        ...process.env,
        PORT: String(port),
        GRACEFUL_SHUTDOWN_DELAY_SECONDS: String(DELAY_SECONDS),
        GRACEFUL_SHUTDOWN_TIMEOUT_SECONDS: String(TIMEOUT_SECONDS),
        LOG_LEVEL: 'warn',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const app = new TestApp(port, child)
    await app.waitUntilReady()
    return app
  }

  async waitUntilReady() {
    for (let attempt = 0; attempt < 300; attempt++) {
      if (this.exitCode !== null) {
        throw new Error(`app exited during startup: ${this.stderr}`)
      }
      if ((await statusOf(this.port, '/status')) === 200) {
        return
      }
      await sleep(100)
    }
    throw new Error(`app did not become ready: ${this.stderr}`)
  }

  async stop() {
    if (this.exitCode === null) {
      this.child.kill('SIGKILL')
      await this.exited
    }
  }
}

describe('graceful shutdown', function () {
  this.timeout(90000)

  let app

  afterEach(async function () {
    if (app) {
      await app.stop()
      app = null
    }
  })

  it('drains readiness before closing the listener', async function () {
    app = await TestApp.start()

    expect(await statusOf(app.port, '/status')).to.equal(200)

    const signalledAt = Date.now()
    app.child.kill('SIGTERM')

    // Wait for the signal to take effect, i.e. readiness stops reporting healthy.
    let readiness = 200
    for (let attempt = 0; attempt < 50 && readiness === 200; attempt++) {
      await sleep(50)
      readiness = await statusOf(app.port, '/status')
    }

    // Ids collapse so late requests group by route, the filename after a
    // version is masked, and the query string is never logged: it carries a
    // pathname on some routes and could carry a credential on a future one.
    //
    // Not awaited: the middleware logs on receipt, before routing, and these
    // handlers call history-v1, which the acceptance stack does not run. Waiting
    // for a response would outlast the drain window.
    const filename = 'shouldNeverBeLogged.tex'
    requestOf(
      app.port,
      `/project/6aaa16e5ad93cca40c31572d/version/5/${filename}`
    )
    requestOf(
      app.port,
      `/project/6aaa16e5ad93cca40c31572d/diff?pathname=${filename}&from=1&to=2`
    )
    await sleep(100)

    // The regression this guards: closing the listener before the drain elapses
    // turns resets into connection refusals. Asserted first so that reordering
    // the shutdown fails here rather than on a downstream null status.
    expect(
      await canConnect(app.port),
      'listener should still accept connections while readiness drains'
    ).to.be.true

    // Readiness must fail so Kubernetes stops routing to us.
    expect(readiness, 'readiness should report 503 during shutdown').to.equal(
      503
    )

    // Liveness must keep passing, otherwise Kubernetes restarts us mid-drain.
    const liveness = await requestOf(app.port, '/health_check')
    expect(liveness.status, 'liveness should pass during shutdown').to.equal(
      200
    )

    // Clients must stop reusing the socket, so there is nothing left to cut
    // when the listener closes.
    expect(
      liveness.connection,
      'responses during shutdown should ask the client to close the connection'
    ).to.equal('close')

    // A body the parser rejects never reaches a route, so this only holds while
    // the shutdown middleware sits ahead of express.json().
    const rejected = await postMalformedJson(
      app.port,
      '/project/000000000000000000000000/flush'
    )
    // The status is whatever the error handler maps a parser SyntaxError to;
    // only the header below is the ordering guard.
    expect(rejected.status, 'malformed body should be rejected').to.be.at.least(
      400
    )
    expect(
      rejected.connection,
      'parser error responses during shutdown should also close the connection'
    ).to.equal('close')

    await app.exited
    const shutdownMs = Date.now() - signalledAt

    // Asserted before the shape checks below: a regression that logs the raw
    // path or the query string must fail here, on the leak itself, rather than
    // short-circuiting on a path mismatch.
    expect(
      app.stdout,
      'the filename must not reach the logs by any route'
    ).to.not.include(filename)

    const logged = lateRequestLogs(app.stdout)
    const snapshot = logged.find(entry => entry.path.includes('/version/'))
    expect(snapshot, `no snapshot request logged in: ${app.stdout}`).to.exist
    expect(snapshot.path).to.equal('/project/:id/version/:id/:filename')
    expect(snapshot.method).to.equal('GET')

    const diff = logged.find(entry => entry.path.endsWith('/diff'))
    expect(diff, `diff not logged; saw: ${logged.map(e => e.path).join(', ')}`)
      .to.exist
    expect(diff.path).to.equal('/project/:id/diff')

    expect(app.exitCode, app.stderr).to.equal(0)
    expect(
      shutdownMs,
      'should not exit before the traffic drain elapses'
    ).to.be.greaterThanOrEqual(DELAY_SECONDS * 1000)
    expect(await canConnect(app.port)).to.be.false
  })

  it('cuts off an in-flight request once the connection drain expires', async function () {
    app = await TestApp.start()

    // Complete headers with a Content-Length, then withhold the body. The
    // request reaches Express, which waits on the body, so the connection is
    // in-flight rather than idle: closeIdleConnections() leaves it alone and
    // only the connection-drain timeout can end it.
    const socket = net.connect({ port: app.port, host: '127.0.0.1' })
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve)
      socket.once('error', reject)
    })
    socket.write(
      'POST /project/000000000000000000000000/flush HTTP/1.1\r\n' +
        'Host: localhost\r\n' +
        'Content-Type: application/json\r\n' +
        'Content-Length: 1000\r\n' +
        '\r\n'
    )

    const closedAt = new Promise(resolve => {
      socket.on('close', () => resolve(Date.now()))
      socket.on('error', () => resolve(Date.now()))
    })

    // Let the server read the headers before signalling.
    await sleep(250)
    const signalledAt = Date.now()
    app.child.kill('SIGTERM')

    const heldMs = (await closedAt) - signalledAt
    socket.destroy()

    // Held through the traffic drain, then cut off by the connection drain.
    // Dropping the traffic drain would end it after TIMEOUT alone, so this
    // lower bound is what distinguishes the two.
    expect(
      heldMs,
      'in-flight request should be held until the connection drain expires'
    ).to.be.greaterThanOrEqual((DELAY_SECONDS + TIMEOUT_SECONDS) * 1000 - 250)

    expect(
      heldMs,
      'in-flight request should be cut off, not waited out'
    ).to.be.lessThan((DELAY_SECONDS + TIMEOUT_SECONDS) * 1000 + 5000)

    await app.exited
    expect(app.exitCode, app.stderr).to.equal(0)
  })
})
