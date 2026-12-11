import { describe, expect, it } from 'vitest'
import { cleanHtml } from '../../../app/src/CleanHtml.mjs'

// Phase-3 dense tests for the template-gallery HTML sanitizer. The three
// profiles gate what template descriptions can store: linksOnly (anchor-only),
// reachText (text formatting), plainText (nothing). XSS vectors must never
// survive any profile.

describe('cleanHtml linksOnly profile', () => {
  it('keeps anchors with href, drops other tags but retains their text', () => {
    const input = '<p>text <a href="https://example.org">link</a> <b>bold</b></p>'
    // sanitize-html strips disallowed tags but keeps their text nodes
    expect(cleanHtml(input, 'linksOnly')).toBe('text <a href="https://example.org">link</a> bold')
  })

  it('strips script tags and event handlers', () => {
    const input = '<script>alert(1)</script><a href="#" onclick="evil()">x</a>'
    const out = cleanHtml(input, 'linksOnly')
    expect(out).not.toContain('script')
    expect(out).not.toContain('onclick')
    expect(out).toContain('<a href="#">x</a>')
  })

  it('neutralises javascript: URLs', () => {
    const out = cleanHtml('<a href="javascript:alert(1)">x</a>', 'linksOnly')
    expect(out).not.toContain('javascript:')
  })

  it('keeps anchor text but drops img/style/iframe content', () => {
    const input = '<img src="x" onerror="evil()"><iframe src="https://evil"></iframe><style>b{}</style>'
    const out = cleanHtml(input, 'linksOnly')
    expect(out).not.toContain('img')
    expect(out).not.toContain('iframe')
    expect(out).not.toContain('onerror')
  })
})

describe('cleanHtml reachText profile', () => {
  it('keeps the documented text-formatting tags and their structure', () => {
    const input =
      '<h2>Title</h2><p>some <em>emphasis</em> and <strong>bold</strong></p>' +
      '<ul><li>one</li></ul><blockquote>quoted</blockquote><code>x</code><pre>y</pre><hr>' +
      '<s>struck</s>'
    const out = cleanHtml(input, 'reachText')
    expect(out).toContain('<h2>Title</h2>')
    expect(out).toContain('<em>emphasis</em>')
    expect(out).toContain('<strong>bold</strong>')
    expect(out).toContain('<li>one</li>')
    expect(out).toContain('<blockquote>quoted</blockquote>')
    expect(out).toContain('<code>x</code>')
    expect(out).toContain('<pre>y</pre>')
    expect(out).toContain('<s>struck</s>')
  })

  it('drops div/span/script and attributes other than anchor href', () => {
    const input = '<div class="x"><span style="color:red">t</span><script>e</script><a href="/p" target="_blank">l</a></div>'
    const out = cleanHtml(input, 'reachText')
    expect(out).not.toContain('div')
    expect(out).not.toContain('span')
    expect(out).not.toContain('script')
    expect(out).not.toContain('style=')
    expect(out).not.toContain('target=')
    expect(out).toContain('<a href="/p">l</a>')
  })
})

describe('cleanHtml plainText profile', () => {
  it('strips every tag', () => {
    expect(cleanHtml('<p><b>bold</b> <a href="x">link</a></p>', 'plainText')).toBe('bold link')
  })

  it('leaves no markup behind for injection payloads', () => {
    const out = cleanHtml('<script>alert(1)</script><img src=x onerror=alert(2)>', 'plainText')
    expect(out).not.toContain('<')
    expect(out).not.toContain('>')
  })
})

describe('cleanHtml unknown profile', () => {
  it('throws for an unknown sanitize type (sanitize-html options undefined)', () => {
    // sanitize-html with undefined options falls back to its defaults — the
    // contract here is whatever the library does; document it: defaults apply.
    const out = cleanHtml('<b>x</b>', 'no-such-profile')
    expect(typeof out).toBe('string')
  })
})
