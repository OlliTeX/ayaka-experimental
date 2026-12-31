const HTTP_PROTOCOLS = new Set(['http:', 'https:'])
const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/

function parseHttpUrl(value) {
  if (typeof value !== 'string' || value.length === 0) return null
  try {
    const url = new URL(value)
    return HTTP_PROTOCOLS.has(url.protocol) ? url : null
  } catch {
    return null
  }
}

function addOrigin(origins, value) {
  const url = parseHttpUrl(value)
  if (url) origins.add(url.origin)
}

function hostWithoutProtocol(value, fallback) {
  return String(value || fallback)
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
}

/**
 * Return the origins that the web process may legitimately contact for a
 * git-bridge snapshot. Only the configured snapshot base and explicit public
 * URLs are trusted; the separate diagnostics/internal listener is not implicitly
 * trusted.
 */
export function getAllowedGitBridgeOrigins(settings = {}, env = process.env) {
  const origins = new Set()
  for (const value of [
    env.GIT_BRIDGE_PUBLIC_BASE_URL,
    env.GIT_BRIDGE_POSTBACK_BASE_URL,
    env.GIT_BRIDGE_URL,
    settings?.gitBridgePublicBaseUrl,
  ]) {
    addOrigin(origins, value)
  }

  const host = hostWithoutProtocol(env.GIT_BRIDGE_HOST, 'git-bridge')
  addOrigin(origins, `http://${host}:${env.GIT_BRIDGE_PORT || '8000'}`)
  return origins
}

function pathPartsAfterApi(pathname) {
  const parts = pathname.split('/').filter(Boolean)
  const apiIndex = parts.lastIndexOf('api')
  return apiIndex < 0 ? null : parts.slice(apiIndex + 1)
}

function invalid(file, state = 'error') {
  return { valid: false, errors: [{ file, state }] }
}

/**
 * Validate the URL contract emitted by CandidateSnapshot.JSONRepresentation:
 *   /api/<project>/<uuid>?key=<postback-key> for changed files and
 *   /api/<project>/<postback-key>/postback for the completion callback.
 * A base path is allowed before `api`, but no other path or origin is accepted.
 */
export function validateSnapshotUrls(
  projectId,
  files,
  postbackUrl,
  allowedOrigins
) {
  const allowed = new Set(allowedOrigins || [])
  const postback = parseHttpUrl(postbackUrl)
  if (
    !postback ||
    !allowed.has(postback.origin) ||
    postback.search ||
    postback.hash
  ) {
    return invalid('postbackUrl')
  }

  const postbackParts = pathPartsAfterApi(postback.pathname)
  if (
    !postbackParts ||
    postbackParts.length !== 3 ||
    postbackParts[0] !== projectId ||
    postbackParts[2] !== 'postback' ||
    !SAFE_SEGMENT.test(postbackParts[1])
  ) {
    return invalid('postbackUrl')
  }
  const postbackKey = postbackParts[1]

  if (!Array.isArray(files)) return invalid('files')
  for (const file of files) {
    if (!file || typeof file.name !== 'string') return invalid('files')
    if (!file.url) continue

    const fileUrl = parseHttpUrl(file.url)
    if (!fileUrl || fileUrl.origin !== postback.origin || fileUrl.hash) {
      return invalid(file.name)
    }
    const fileParts = pathPartsAfterApi(fileUrl.pathname)
    if (
      !fileParts ||
      fileParts.length !== 2 ||
      fileParts[0] !== projectId ||
      !SAFE_SEGMENT.test(fileParts[1]) ||
      fileUrl.searchParams.get('key') !== postbackKey ||
      [...fileUrl.searchParams.keys()].length !== 1 ||
      [...fileUrl.searchParams.keys()][0] !== 'key'
    ) {
      return invalid(file.name)
    }
  }
  return { valid: true, errors: [] }
}
