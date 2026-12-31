import { describe, expect, it } from 'vitest'
import {
  getAllowedGitBridgeOrigins,
  validateSnapshotUrls,
} from '../../../../modules/git-bridge/app/src/SnapshotUrlValidation.mjs'

const PROJECT_ID = '0123456789abcdef01234567'
const KEY = 'postback-key_123'
const FILE_ID = 'file-uuid_456'

function urls({ origin = 'http://git-bridge:8000', basePath = '' } = {}) {
  return {
    postbackUrl: `${origin}${basePath}/api/${PROJECT_ID}/${KEY}/postback`,
    files: [
      {
        name: 'main.tex',
        url: `${origin}${basePath}/api/${PROJECT_ID}/${FILE_ID}?key=${KEY}`,
      },
    ],
  }
}

function allowedOrigins() {
  return getAllowedGitBridgeOrigins(
    { gitBridgePublicBaseUrl: 'https://git.example.test/bridge' },
    {
      GIT_BRIDGE_HOST: 'git-bridge',
      GIT_BRIDGE_PORT: '8000',
      GIT_BRIDGE_INTERNAL_PORT: '8001',
    }
  )
}

describe('snapshot URL validation', function () {
  it('accepts the URL shape emitted by the Go bridge', function () {
    const { postbackUrl, files } = urls()
    expect(
      validateSnapshotUrls(PROJECT_ID, files, postbackUrl, allowedOrigins())
    ).toEqual({ valid: true, errors: [] })
  })

  it('accepts a configured public base path and unchanged files', function () {
    const { postbackUrl, files } = urls({
      origin: 'https://git.example.test',
      basePath: '/bridge',
    })
    files.push({ name: 'sample.bib', url: null })
    expect(
      validateSnapshotUrls(PROJECT_ID, files, postbackUrl, allowedOrigins())
    ).toEqual({ valid: true, errors: [] })
  })

  it('rejects an arbitrary postback origin before any request is made', function () {
    const { postbackUrl, files } = urls({
      origin: 'http://127.0.0.1:9',
    })
    const result = validateSnapshotUrls(
      PROJECT_ID,
      files,
      postbackUrl,
      allowedOrigins()
    )
    expect(result.valid).toBe(false)
    expect(result.errors[0].file).toBe('postbackUrl')
  })

  it('does not implicitly trust the diagnostics listener', function () {
    const { postbackUrl, files } = urls({ origin: 'http://git-bridge:8001' })
    expect(
      validateSnapshotUrls(PROJECT_ID, files, postbackUrl, allowedOrigins())
        .valid
    ).toBe(false)
  })

  it('rejects a changed-file URL on another origin', function () {
    const { postbackUrl, files } = urls()
    files[0].url = `http://127.0.0.1:9/api/${PROJECT_ID}/${FILE_ID}?key=${KEY}`
    const result = validateSnapshotUrls(
      PROJECT_ID,
      files,
      postbackUrl,
      allowedOrigins()
    )
    expect(result.valid).toBe(false)
    expect(result.errors[0].file).toBe('main.tex')
  })

  it('rejects a different project, key, or extra query parameter', function () {
    const otherProject = 'fedcba9876543210fedcba98'
    const { postbackUrl, files } = urls()
    expect(
      validateSnapshotUrls(
        otherProject,
        files,
        postbackUrl,
        allowedOrigins()
      ).valid
    ).toBe(false)

    files[0].url = `http://git-bridge:8000/api/${PROJECT_ID}/${FILE_ID}?key=wrong`
    expect(
      validateSnapshotUrls(PROJECT_ID, files, postbackUrl, allowedOrigins())
        .valid
    ).toBe(false)

    files[0].url = `http://git-bridge:8000/api/${PROJECT_ID}/${FILE_ID}?key=${KEY}&admin=true`
    expect(
      validateSnapshotUrls(PROJECT_ID, files, postbackUrl, allowedOrigins())
        .valid
    ).toBe(false)
  })

  it('rejects traversal, non-HTTP URLs, and malformed postback paths', function () {
    const { postbackUrl, files } = urls()
    files[0].url = `http://git-bridge:8000/api/${PROJECT_ID}/../secret?key=${KEY}`
    expect(
      validateSnapshotUrls(PROJECT_ID, files, postbackUrl, allowedOrigins())
        .valid
    ).toBe(false)

    files[0].url = 'file:///etc/passwd'
    expect(
      validateSnapshotUrls(PROJECT_ID, files, postbackUrl, allowedOrigins())
        .valid
    ).toBe(false)

    expect(
      validateSnapshotUrls(
        PROJECT_ID,
        files,
        `http://git-bridge:8000/api/${PROJECT_ID}/not-a-postback`,
        allowedOrigins()
      ).valid
    ).toBe(false)
  })
})
