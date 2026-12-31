export function acceptsJson(req) {
  return req.accepts(['html', 'json']) === 'json'
}

export function expectsHtml(req) {
  return req.accepts(['json', 'html']) === 'html'
}
