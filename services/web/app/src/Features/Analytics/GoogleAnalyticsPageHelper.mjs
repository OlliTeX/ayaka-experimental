// List of query string parameters that may be passed in URLs sent to Google
// Analytics. The click IDs are kept because Google uses them for Ads
// attribution and the docs say not to strip them.
export const ALLOWED_QUERY_PARAMS = new Set([
  'gclid',
  'gbraid',
  'wbraid',
  'dclid',
  'gad_source',
  'gad_campaignid',
])

const ALLOWED_QUERY_PARAM_PREFIX = 'utm_'
const PROJECT_ID = '([0-9a-f]{24})'

// [pattern, rewritten path (or a function of the match) or null to keep the
// path, page title]. The first match wins.
const PATH_RULES = [
  [new RegExp(`^/project/${PROJECT_ID}/?$`, 'i'), null, 'Project'],
  [
    new RegExp(`^/project/${PROJECT_ID}/detach(ed|er)/?$`, 'i'),
    null,
    'Project',
  ],
  // These pages keep their own title. Their tokens are not in the path.
  [
    new RegExp(`^/project/${PROJECT_ID}/(share|sharing-updates)/?$`, 'i'),
    null,
    undefined,
  ],
  [
    new RegExp(`^/project/${PROJECT_ID}/invite/token/[^/]+(/|$)`, 'i'),
    match => `/project/${match[1]}/invite/token/[token]`,
    undefined,
  ],
  [
    new RegExp(`^/project/${PROJECT_ID}/.+`, 'i'),
    match => `/project/${match[1]}/[redacted]`,
    'Project-related',
  ],
  [/^\/read\/[a-z]{12}(\/|$)/i, '/read/[token]', 'Link sharing'],
  [/^\/[0-9]+[a-z]{6,12}(\/|$)/i, '/[token]', 'Link sharing'],
  [
    /^\/subscription\/invites\/[^/]+(\/|$)/i,
    '/subscription/invites/[token]',
    undefined,
  ],
]

/**
 * @param {string} pathname
 * @returns {{ pathname: string, title?: string }}
 */
function sanitisePathname(pathname) {
  // Express decodes the path before routing, so match on the decoded path or an
  // encoded character (such as %35 for 5) would get past the rules.
  let decoded = pathname
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    // keep the raw path, which will not match the rules
  }
  for (const [pattern, rewritten, title] of PATH_RULES) {
    const match = pattern.exec(decoded)
    if (match) {
      const path =
        typeof rewritten === 'function' ? rewritten(match) : rewritten
      return { pathname: path ?? pathname, title }
    }
  }
  // Fall back to redacting any segment that looks like an email address
  const segments = pathname
    .split('/')
    .map(segment =>
      segment.includes('@') || segment.toLowerCase().includes('%40')
        ? '[redacted]'
        : segment
    )
  return { pathname: segments.join('/') }
}

/**
 * @param {string} search the query string, including the leading "?"
 * @returns {string}
 */
function sanitiseSearch(search) {
  const params = new URLSearchParams(search)
  for (const key of new Set(params.keys())) {
    if (
      !ALLOWED_QUERY_PARAMS.has(key) &&
      !key.startsWith(ALLOWED_QUERY_PARAM_PREFIX)
    ) {
      params.delete(key)
    }
  }
  const kept = params.toString()
  return kept ? `?${kept}` : ''
}

/**
 * @param {URL} url
 * @returns {{ href: string, title?: string }}
 */
function sanitiseUrl(url) {
  const { pathname, title } = sanitisePathname(url.pathname)
  return { href: url.origin + pathname + sanitiseSearch(url.search), title }
}

/**
 * Compute the page values to send to Google Analytics in place of the ones it
 * would read from the browser, so that project names, link-sharing and invite
 * tokens, and non-allowlisted query parameters are not sent.
 *
 * @param {{ path: string, referer?: string, siteUrl: string }} input
 * @returns {{ page_location?: string, page_title?: string, page_referrer?: string }}
 */
export function getGoogleAnalyticsPageOverrides({ path, referer, siteUrl }) {
  /** @type {{ page_location?: string, page_title?: string, page_referrer?: string }} */
  const overrides = {}

  const pageUrl = new URL(path, new URL(siteUrl).origin)
  const page = sanitiseUrl(pageUrl)
  if (page.href !== pageUrl.href) {
    overrides.page_location = page.href
  }
  if (page.title) {
    overrides.page_title = page.title
  }

  if (referer && URL.canParse(referer)) {
    const refererUrl = new URL(referer)
    const { href } = sanitiseUrl(refererUrl)
    if (href !== refererUrl.href) {
      overrides.page_referrer = href
    }
  }

  return overrides
}
