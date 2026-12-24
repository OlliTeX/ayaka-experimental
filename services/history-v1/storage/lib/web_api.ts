import Settings from '@overleaf/settings'
import { fetchNothing } from '@overleaf/fetch-utils'
import type { WebTrackedChangeAction } from './tracked_change_events.ts'

const MAX_HTTP_REQUEST_LENGTH = 5000

// Below web's max_json_request_size, which is 12 MiB by default.
const MAX_REQUEST_BYTES = 8 * 1024 * 1024

export function splitTrackedChangeActions(
  actions: WebTrackedChangeAction[],
  maxBytes: number = MAX_REQUEST_BYTES
): WebTrackedChangeAction[][] {
  const requests: WebTrackedChangeAction[][] = []
  let request: WebTrackedChangeAction[] = []
  let requestBytes = 0
  for (const action of actions) {
    let part: WebTrackedChangeAction | null = null
    for (const preview of action.previews) {
      const bytes = Buffer.byteLength(JSON.stringify(preview))
      if (request.length > 0 && requestBytes + bytes > maxBytes) {
        requests.push(request)
        request = []
        requestBytes = 0
        part = null
      }
      if (part == null) {
        part = { ...action, changeContributors: [], previews: [] }
        request.push(part)
      }
      part.previews.push(preview)
      part.changeContributors = [
        ...new Set([...part.changeContributors, ...preview.userIds]),
      ]
      requestBytes += bytes
    }
  }
  if (request.length > 0) {
    requests.push(request)
  }
  return requests
}

export type ProjectModifiedBookmark = {
  timestamp: number
  fromVersion: number
  toVersion: number
}

export async function notifyProjectModified(
  projectId: string,
  bookmark: ProjectModifiedBookmark,
  { notify }: { notify: boolean }
): Promise<void> {
  const url = new URL(
    `/project/${projectId}/history/modified`,
    Settings.apis.web.url
  )

  await fetchNothing(url, {
    method: 'POST',
    json: { ...bookmark, notify },
    basicAuth: {
      user: Settings.apis.web.user,
      password: Settings.apis.web.pass,
    },
    signal: AbortSignal.timeout(MAX_HTTP_REQUEST_LENGTH),
  })
}

export async function notifyTrackedChangeActions(
  projectId: string,
  actions: WebTrackedChangeAction[]
): Promise<void> {
  const url = new URL(
    `/project/${projectId}/tracked-change-actions`,
    Settings.apis.web.url
  )

  await fetchNothing(url, {
    method: 'POST',
    json: { actions },
    basicAuth: {
      user: Settings.apis.web.user,
      password: Settings.apis.web.pass,
    },
    signal: AbortSignal.timeout(MAX_HTTP_REQUEST_LENGTH),
  })
}
