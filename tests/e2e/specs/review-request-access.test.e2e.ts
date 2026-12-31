import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'
import { loginRobust } from '../helpers/auth'

const mongoContainer = process.env.E2E_MONGO_CONTAINER || 'ol-e2e-mongo-1'

type Account = {
  email: string
  password: string
  first_name: string
  last_name: string
}

function mongoEval(script: string): string {
  return execFileSync(
    'docker',
    [
      'exec',
      mongoContainer,
      'mongosh',
      '--quiet',
      'sharelatex',
      '--eval',
      script,
    ],
    { encoding: 'utf8' },
  )
}

async function request(
  page: import('@playwright/test').Page,
  path: string,
  options: { method?: string; body?: string } = {},
) {
  return page.evaluate(
    async ({ path, options }) => {
      const token = document.querySelector('meta[name="ol-csrfToken"]')?.content
      const response = await fetch(path, {
        ...options,
        credentials: 'include',
        headers: {
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { 'X-CSRF-TOKEN': token } : {}),
        },
      })
      return { status: response.status, body: await response.text() }
    },
    { path, options },
  )
}

async function registerAndLogin(
  page: import('@playwright/test').Page,
  account: Account,
) {
  await page.goto('/register', { waitUntil: 'domcontentloaded' })
  await page.fill('input[name="first_name"]', account.first_name)
  await page.fill('input[name="last_name"]', account.last_name)
  await page.fill('input[name="email"]', account.email)
  await page.fill('input[name="password"]', account.password)
  await page.click('button[type="submit"]')
  await page.waitForTimeout(2000)
  await loginRobust(page, account.email, account.password)
}

async function createProjectAndOpen({
  ownerPage,
  requesterPage,
  projectName,
  role = 'readOnly',
  trackChanges = true,
  migration = false,
}: {
  ownerPage: import('@playwright/test').Page
  requesterPage: import('@playwright/test').Page
  projectName: string
  role?: 'readOnly' | 'review'
  trackChanges?: boolean
  migration?: boolean
}) {
  const requesterId = await requesterPage
    .locator('meta[name="ol-user_id"]')
    .getAttribute('content')
  expect(requesterId).toMatch(/^[0-9a-f]{24}$/)
  const ownerId = await ownerPage
    .locator('meta[name="ol-user_id"]')
    .getAttribute('content')
  expect(ownerId).toMatch(/^[0-9a-f]{24}$/)

  const created = await request(ownerPage, '/project/new', {
    method: 'POST',
    body: JSON.stringify({ projectName }),
  })
  expect(created.status, 'create project').toBe(200)
  const projectId = JSON.parse(created.body).project_id
  expect(projectId).toMatch(/^[0-9a-f]{24}$/)

  // Fixture setup only: grant the requester the requested membership and set
  // the owner's track-changes feature. The UI and API behavior remains e2e.
  const membershipField = role === 'review' ? 'reviewer_refs' : 'readOnly_refs'
  const grant = mongoEval(
    `const r=db.projects.updateOne({_id:ObjectId('${projectId}')},{$addToSet:{${membershipField}:ObjectId('${requesterId}')}}); printjson(r);`,
  )
  expect(grant).toMatch(/modifiedCount:\s*1/)
  const featureUpdate = mongoEval(
    `const r=db.users.updateOne({_id:ObjectId('${ownerId}')},{$set:{'features.trackChanges':${trackChanges}}}); printjson(r);`,
  )
  expect(featureUpdate).toMatch(/matchedCount:\s*1/)

  if (migration) {
    await requesterPage.addInitScript(() => {
      const cache = window.metaAttributesCache || new Map()
      cache.set('ol-splitTestVariants', {
        'writefull-toolbar-migration': 'enabled',
      })
      window.metaAttributesCache = cache
    })
  }
  await requesterPage.goto(`/Project/${projectId}`, {
    waitUntil: 'domcontentloaded',
  })
  return { projectId, requesterId }
}

async function sendAndVerifyRequest({
  ownerPage,
  requesterPage,
  projectId,
  requesterId,
}: {
  ownerPage: import('@playwright/test').Page
  requesterPage: import('@playwright/test').Page
  projectId: string
  requesterId: string
}) {
  const send = requesterPage.getByRole('button', {
    name: 'Send request',
    exact: true,
  })
  await send.waitFor({ state: 'visible', timeout: 15_000 })
  const responsePromise = requesterPage.waitForResponse(
    (response) =>
      response.url().includes('/request-access') &&
      response.request().method() === 'POST',
    { timeout: 30_000 },
  )
  await send.click()
  const response = await responsePromise
  expect(response.status(), 'request access').toBe(204)

  const requests = await request(
    ownerPage,
    `/project/${projectId}/access-requests`,
  )
  expect(requests.status).toBe(200)
  const body = JSON.parse(requests.body)
  expect(
    body.editAccessRequests.some(
      (entry: { _id?: string }) => entry._id === requesterId,
    ),
  ).toBe(true)
}

async function cleanup({
  ownerContext,
  requesterContext,
  ownerPage,
  requesterPage,
  owner,
  requester,
  projectId,
  requesterId,
}: {
  ownerContext: import('@playwright/test').BrowserContext
  requesterContext: import('@playwright/test').BrowserContext
  ownerPage: import('@playwright/test').Page
  requesterPage: import('@playwright/test').Page
  owner: Account
  requester: Account
  projectId: string
  requesterId: string
}) {
  if (projectId) {
    await request(ownerPage, `/project/${projectId}`, {
      method: 'DELETE',
    }).catch(() => {})
  }
  if (requesterId) {
    await request(requesterPage, '/user/delete', {
      method: 'POST',
      body: JSON.stringify({ password: requester.password }),
    }).catch(() => {})
  }
  await request(ownerPage, '/user/delete', {
    method: 'POST',
    body: JSON.stringify({ password: owner.password }),
  }).catch(() => {})
  await ownerContext.close()
  await requesterContext.close()
}

function accounts(suffix: string) {
  return {
    owner: {
      email: `review-owner-${suffix}@e2e.test`,
      password: `Owner-${randomBytes(12).toString('base64url')}`,
      first_name: 'Review',
      last_name: 'Owner',
    },
    requester: {
      email: `review-requester-${suffix}@e2e.test`,
      password: `Requester-${randomBytes(12).toString('base64url')}`,
      first_name: 'Review',
      last_name: 'Requester',
    },
  }
}

test('read-only request access uses the direct toggle in toolbar migration', async ({
  browser,
}) => {
  const suffix = `${Date.now()}-${randomBytes(4).toString('hex')}`
  const { owner, requester } = accounts(suffix)
  const projectName = `review-access-${suffix}`
  const ownerContext = await browser.newContext()
  const ownerPage = await ownerContext.newPage()
  const requesterContext = await browser.newContext()
  const requesterPage = await requesterContext.newPage()
  let projectId = ''
  let requesterId = ''

  try {
    await registerAndLogin(ownerPage, owner)
    await registerAndLogin(requesterPage, requester)
    ;({ projectId, requesterId } = await createProjectAndOpen({
      ownerPage,
      requesterPage,
      projectName,
      migration: true,
    }))

    const toggle = requesterPage.locator('.request-access-toggle-button')
    await toggle.waitFor({ state: 'visible', timeout: 90_000 })
    await expect(toggle).toHaveCount(1)
    await expect(
      requesterPage.locator('.review-mode-switcher-container'),
    ).toHaveCount(0)
    await toggle.click()
    await sendAndVerifyRequest({
      ownerPage,
      requesterPage,
      projectId,
      requesterId,
    })
  } finally {
    await cleanup({
      ownerContext,
      requesterContext,
      ownerPage,
      requesterPage,
      owner,
      requester,
      projectId,
      requesterId,
    })
  }
})

test('reviewer with tracked-write uses the request item in the portal switcher', async ({
  browser,
}) => {
  const suffix = `${Date.now()}-${randomBytes(4).toString('hex')}`
  const { owner, requester } = accounts(suffix)
  const projectName = `review-access-${suffix}`
  const ownerContext = await browser.newContext()
  const ownerPage = await ownerContext.newPage()
  const requesterContext = await browser.newContext()
  const requesterPage = await requesterContext.newPage()
  let projectId = ''
  let requesterId = ''

  try {
    await registerAndLogin(ownerPage, owner)
    await registerAndLogin(requesterPage, requester)
    ;({ projectId, requesterId } = await createProjectAndOpen({
      ownerPage,
      requesterPage,
      projectName,
      role: 'review',
      trackChanges: true,
    }))

    const switcher = requesterPage.locator(
      '.review-mode-switcher-toggle-button',
    )
    await switcher.waitFor({ state: 'visible', timeout: 90_000 })
    await expect(
      requesterPage.locator('.review-mode-switcher-container'),
    ).toHaveCount(1)
    await switcher.click()
    const requestItem = requesterPage
      .getByRole('menuitem')
      .filter({ hasText: 'Request edit access' })
      .first()
    await requestItem.waitFor({ state: 'visible', timeout: 15_000 })
    await requestItem.click()
    await sendAndVerifyRequest({
      ownerPage,
      requesterPage,
      projectId,
      requesterId,
    })
  } finally {
    await cleanup({
      ownerContext,
      requesterContext,
      ownerPage,
      requesterPage,
      owner,
      requester,
      projectId,
      requesterId,
    })
  }
})
