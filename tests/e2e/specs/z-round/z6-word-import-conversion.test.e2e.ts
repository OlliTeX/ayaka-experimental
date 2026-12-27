/**
 * z6-word-import-conversion.test.e2e.ts — board Z6 (TODO-40977d60,
 * PR #151): base-converter-deps / pandoc docx+markdown import conversions.
 *
 * AUDIT RESULT 2026-12-26: the conversion chain is fully wired in the
 * current tree (web routes gated on Settings.enablePandocConversions →
 * DocumentConversionManager → clsi ConversionManager → CommandRunner
 * docker-runs Settings.pandocImage). The e2e stack now enables it
 * (tests/e2e/docker-compose.test.yml: ENABLE_PANDOC_CONVERSIONS +
 * PANDOC_IMAGE, overridable via .env.test).
 *
 * This spec exercises the REAL conversion end-to-end:
 *   T1: a minimal .docx fixture POSTed to /project/new/import-document
 *       ?type=docx converts to a LaTeX project whose main.tex contains the
 *       fixture's marker text.
 *   T2: the legacy /project/new/import-docx route stays compatible.
 * On deployments with ENABLE_PANDOC_CONVERSIONS unset the routes 404 and
 * the legs skip (the gating contract itself is pinned by z8-reference-picker-
 * gating's feature-flag assertions).
 */
import { test, expect } from '@playwright/test'
import { loginRobust } from '../../helpers/auth'
import { USER } from '../../fixtures/credentials'
import { execSync } from 'child_process'
import { writeFileSync, readFileSync } from 'fs'

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:7420'
const RUN = Math.random().toString(36).slice(2, 8)
const MARKER = 'Z6UNIQ' + RUN

/** minimal-but-valid .docx (pandoc reads a bare word/document.xml package) */
function buildDocxFixture(path: string, marker: string) {
  const ct =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>'
  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>'
  const doc =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body><w:p><w:r><w:t>' + marker +
    ' hello from the z6 e2e fixture</w:t></w:r></w:p></w:body></w:document>'
  writeFileSync('/tmp/z6-ct.xml', ct)
  writeFileSync('/tmp/z6-rels.xml', rels)
  writeFileSync('/tmp/z6-doc.xml', doc)
  writeFileSync(
    '/tmp/z6-build.py',
    'import zipfile, sys\n' +
      'out, ct, rels, doc = sys.argv[1:5]\n' +
      'with zipfile.ZipFile(out, "w") as z:\n' +
      '    z.writestr("[Content_Types].xml", open(ct).read())\n' +
      '    z.writestr("_rels/.rels", open(rels).read())\n' +
      '    z.writestr("word/document.xml", open(doc).read())\n'
  )
  execSync('python3 /tmp/z6-build.py ' + path + ' /tmp/z6-ct.xml /tmp/z6-rels.xml /tmp/z6-doc.xml', {
    encoding: 'utf8',
  })
}

function mongoEval(script: string): string {
  writeFileSync('/tmp/z6-q.js', script)
  return execSync('docker exec -i ol-e2e-mongo-1 mongosh --quiet sharelatex < /tmp/z6-q.js', {
    encoding: 'utf8',
  }).trim()
}

test.describe('Z6 pandoc word import', () => {
  test.setTimeout(300_000)

  test('T1: docx import converts to a LaTeX project with the fixture text', async ({ browser }) => {
    const fixture = '/tmp/z6-fixture-' + RUN + '.docx'
    buildDocxFixture(fixture, MARKER)
    const buffer = readFileSync(fixture)

    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p as any, USER.email, USER.password)

    const csrf =
      (await p.locator('meta[name="ol-csrfToken"]').getAttribute('content').catch(() => null)) || ''
    const res = await p.request.post(BASE + '/project/new/import-document?type=docx', {
      headers: csrf ? { 'X-Csrf-Token': csrf } : {},
      multipart: {
        qqfile: {
          name: 'fixture.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          buffer,
        },
        name: 'z6-import-' + RUN,
      },
    })
    const status = res.status()
    test.skip(
      status === 404,
      'ENABLE_PANDOC_CONVERSIONS is not enabled on this deployment (routes not registered)'
    )
    expect(status, 'import-document must accept the docx upload').toBe(200)
    const body: any = await res.json()
    expect(body?.success).toBe(true)
    const pid = String(body?.project_id || '')
    expect(pid, 'a project must be created').toMatch(/^[0-9a-f]{24}$/)

    // the converted project must contain main.tex whose content carries the
    // fixture's marker text (proves the REAL pandoc conversion ran)
    const out = mongoEval(
      'var pid = ObjectId("' + pid + '");' +
        'var p = db.projects.findOne({ _id: pid });' +
        'var ref = p && p.rootFolder && p.rootFolder[0]' +
        '  ? p.rootFolder[0].docs.find(function (d) { return d.name === "main.tex"; })' +
        '  : null;' +
        'print("FILE=" + (ref ? "yes" : "no"));' +
        'if (ref) { var d = db.docs.findOne({ _id: ref._id });' +
        'print("CONTENT_HAS_MARKER=" + (d && d.lines ? d.lines.join("\\n").includes("' + MARKER + '") : "nodoc")); }'
    )
    expect(out, 'main.tex must exist in the converted project').toContain('FILE=yes')
    expect(out, 'the converted main.tex must contain the fixture marker text').toContain(
      'CONTENT_HAS_MARKER=true'
    )
    await c.close()
  })

  test('T2: the legacy import-docx route stays compatible', async ({ browser }) => {
    const fixture = '/tmp/z6-fixture2-' + RUN + '.docx'
    buildDocxFixture(fixture, MARKER + 'B')

    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p as any, USER.email, USER.password)

    const csrf =
      (await p.locator('meta[name="ol-csrfToken"]').getAttribute('content').catch(() => null)) || ''
    const res = await p.request.post(BASE + '/project/new/import-docx?type=docx', {
      headers: csrf ? { 'X-Csrf-Token': csrf } : {},
      multipart: {
        qqfile: {
          name: 'fixture.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          buffer: readFileSync(fixture),
        },
        name: 'z6-legacy-' + RUN,
      },
    })
    const status = res.status()
    test.skip(status === 404, 'pandoc conversions disabled on this deployment')
    expect(status, 'legacy import-docx route must work').toBe(200)
    const body: any = await res.json()
    expect(String(body?.project_id || '')).toMatch(/^[0-9a-f]{24}$/)
    await c.close()
  })
})