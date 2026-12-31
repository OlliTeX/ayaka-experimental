/**
 * Remove credentials and sensitive URL components before a URL is written to
 * logs. The original URL is still used for the actual request.
 */
export default function redactUrl(value) {
  try {
    const url = new URL(value)
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    return url.href
  } catch {
    return '<redacted>'
  }
}
