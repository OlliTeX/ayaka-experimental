import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { loginRobust } from '../helpers/auth'
import { api, killProject, mongoEval } from '../parity/harness'
import { USER2 } from '../fixtures/credentials'

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:7420'
const INITIAL_MARKER = 'OL_GIT_INITIAL_7f3a'
const PUSH_MARKER = 'OL_GIT_PUSH_9c2e'

function git(args: string[], cwd?: string) {
  return execFileSync('git', args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    stdio: 'pipe',
  })
}

function clone(projectId: string, token: string, destination: string) {
  fs.rmSync(destination, { recursive: true, force: true })
  git([
    'clone',
    '--quiet',
    `http://git:${token}@127.0.0.1:7420/git/${projectId}`,
    destination,
  ])
}

function readMain(directory: string) {
  return fs.readFileSync(path.join(directory, 'main.tex'), 'utf8')
}

function overleafContainer() {
  const names = execFileSync('docker', ['ps', '--format', '{{.Names}}'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)
  const container = names.find(name => /-e2e-overleaf-1$/.test(name))
  if (!container) throw new Error('overleaf container not found')
  return container
}

/** Call the API-only listener, not the public web/nginx listener. */
function internalApiRequest(
  method: 'GET' | 'POST',
  route: string,
  token?: string,
  body?: unknown
) {
  const output = `/tmp/ol-git-api-${method.toLowerCase()}-body`
  const args = [
    '-sS',
    '--max-time',
    '20',
    '-o',
    output,
    '-w',
    '%{http_code}',
    '-X',
    method,
  ]
  if (token) args.push('-H', `Authorization: Bearer ${token}`)
  if (body !== undefined) {
    args.push('-H', 'Content-Type: application/json', '--data', JSON.stringify(body))
  }
  args.push(`http://127.0.0.1:3000${route}`)
  const status = execFileSync(
    'docker',
    ['exec', overleafContainer(), 'curl', ...args],
    { encoding: 'utf8', timeout: 60_000 }
  ).trim()
  const responseBody = execFileSync(
    'docker',
    ['exec', overleafContainer(), 'cat', output],
    { encoding: 'utf8', timeout: 60_000 }
  ).trim()
  return { status: Number(status), body: responseBody }
}

function waitForPushedContent(projectId: string, token: string, verifyDir: string) {
  let lastError = ''
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      clone(projectId, token, verifyDir)
      if (readMain(verifyDir).includes(PUSH_MARKER)) return ''
      lastError = 'fresh clone did not contain the pushed marker'
    } catch (error: any) {
      lastError = String(error?.message || error).slice(0, 300)
    }
    execFileSync('sleep', ['1.5'], { stdio: 'ignore' })
  }
  return lastError
}

test.describe.configure({ mode: 'serial' })

test('git clone, fetch, commit, push, and fresh-clone round trip', async ({
  page,
}) => {
  test.setTimeout(300_000)
  let pid: string | undefined
  let token = ''
  let tokensBefore: Set<string> | undefined
  const cloneDir = '/tmp/ol-git-push-clone'
  const verifyDir = '/tmp/ol-git-push-verify'

  try {
    await loginRobust(page, USER2.email, USER2.password)
    const created = await api(page, 'POST', '/project/new', {
      projectName: 'e2e-git-push-roundtrip',
    })
    expect(created.status()).toBeLessThan(300)
    const project: any = await created.json()
    pid = project.project_id || project._id
    expect(pid).toMatch(/^[0-9a-f]{24}$/)

    // A session request without the CSRF token must be rejected before the
    // trash route can change the project. The normal cleanup below uses the
    // CSRF-aware api() helper instead.
    const noCsrf = await page.request.post(`${BASE}/project/${pid}/trash`, {
      data: JSON.stringify({ userId: 'null' }),
    })
    expect(noCsrf.status()).toBe(403)

    // Read the baseline before creating a PAT so cleanup can never remove a
    // pre-existing fixture token if a later step fails.
    const beforeResponse = await api(page, 'GET', '/oauth/personal-access-tokens')
    expect(beforeResponse.status()).toBe(200)
    const beforeTokens: any[] = await beforeResponse.json()
    tokensBefore = new Set(beforeTokens.map(item => String(item._id)))

    const tokenResponse = await api(page, 'POST', '/oauth/personal-access-tokens')
    const tokenBody: any = await tokenResponse.json().catch(() => ({}))
    expect(
      [200, 201, 202, 204].includes(tokenResponse.status()),
      JSON.stringify(tokenBody)
    ).toBe(true)
    token = tokenBody.accessToken
    expect(token).toMatch(/^olp_/)

    await page.goto(`/project/${pid}`, { waitUntil: 'commit' })
    const editor = page.locator('.cm-editor').first()
    await expect(editor).toBeVisible({ timeout: 90_000 })
    await editor.click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type(`% ${INITIAL_MARKER}`, { delay: 5 })
    await page.waitForTimeout(3_000)

    // Public nginx path: /git/<project> -> git-bridge smart HTTP.
    clone(pid, token, cloneDir)
    expect(readMain(cloneDir)).toContain(INITIAL_MARKER)

    fs.appendFileSync(path.join(cloneDir, 'main.tex'), `\n% ${PUSH_MARKER}\n`)
    git(['add', 'main.tex'], cloneDir)
    git(['commit', '-m', 'e2e git push round trip'], cloneDir)
    git(['push', 'origin', 'main'], cloneDir)
    git(['fetch', 'origin', 'main'], cloneDir)
    expect(git(['show', 'FETCH_HEAD:main.tex'], cloneDir).toString()).toContain(
      PUSH_MARKER
    )

    const cloneError = waitForPushedContent(pid, token, verifyDir)
    expect(cloneError, `fresh clone contains pushed marker: ${cloneError}`).toBe('')
    expect(git(['symbolic-ref', '--short', 'HEAD'], verifyDir).toString().trim()).toBe(
      'main'
    )

    // The bridge-facing API is internal (:3000), not the public web port.
    const doc = internalApiRequest('GET', `/api/v0/docs/${pid}`, token)
    expect(doc.status).toBe(200)
    expect(JSON.parse(doc.body).latestVerId).toEqual(expect.any(Number))

    const stale = internalApiRequest(
      'POST',
      `/api/v0/docs/${pid}/snapshots`,
      token,
      {
        latestVerId: -1,
        files: [],
        postbackUrl: 'http://git-bridge:8000/api/v0/docs/postback',
      }
    )
    expect(stale.status).toBe(409)
    expect(JSON.parse(stale.body).code).toBe('outOfDate')

    // Port 9 is intentionally closed and loopback-only. A hostile snapshot
    // must be rejected before FileWriter or the postback client can fetch it.
    const hostile = internalApiRequest(
      'POST',
      `/api/v0/docs/${pid}/snapshots`,
      token,
      {
        latestVerId: JSON.parse(doc.body).latestVerId,
        files: [
          {
            name: 'main.tex',
            url: `http://127.0.0.1:9/api/${pid}/security-file?key=security-probe`,
          },
        ],
        postbackUrl: `http://git-bridge:8000/api/${pid}/security-probe/postback`,
      }
    )
    expect(hostile.status).toBe(400)
    expect(JSON.parse(hostile.body).code).toBe('invalidFiles')

    const invalid = await page.request.get(
      `${BASE}/git/${pid}/info/refs?service=git-upload-pack`,
      { headers: { Authorization: 'Bearer invalid-token' } }
    )
    expect(invalid.status()).toBe(401)
  } finally {
    if (pid) {
      try {
        await killProject(page, pid)
        // killProject performs the normal trash/delete transition. Purge only
        // this test's deletedProject record as well; never touch other fixtures.
        mongoEval(
          `db.deletedProjects.deleteMany({'deleterData.deletedProjectId': ObjectId('${pid}')})`
        )
      } catch {
        // Best-effort cleanup must not hide the original test failure.
      }
    }
    if (token && tokensBefore) {
      try {
        const response = await api(page, 'GET', '/oauth/personal-access-tokens')
        const tokens: any[] = await response.json()
        for (const item of tokens) {
          if (!tokensBefore.has(String(item._id))) {
            await api(page, 'DELETE', `/oauth/personal-access-tokens/${item._id}`)
          }
        }
      } catch {
        // The disposable stack is reset between full suite runs as a final
        // safeguard; do not mask a test failure with cleanup errors.
      }
    }
    fs.rmSync(cloneDir, { recursive: true, force: true })
    fs.rmSync(verifyDir, { recursive: true, force: true })
    try {
      execFileSync('docker', [
        'exec',
        overleafContainer(),
        'rm',
        '-f',
        '/tmp/ol-git-api-get-body',
        '/tmp/ol-git-api-post-body',
      ])
    } catch {
      // Temporary probe files are disposable.
    }
  }
})
