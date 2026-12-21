/**
 * Import FIRST in any story file whose components capture window.fetch at
 * module-eval time (hoisted imports run before the story module body), so the
 * app-fetch mock is installed before those modules capture the reference.
 * Storybook has no session: app fetches would log 401/403 otherwise.
 */
const origFetch = window.fetch
window.fetch = async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input?.url ?? ''
  if (url.includes('webpack_hmr')) {
    return origFetch(input as any, init)
  }
  // Consumers call .filter/.map on payloads; yield an array for app fetches.
  return new Response(JSON.stringify([]), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}
export {}