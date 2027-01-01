import { expect } from 'chai'
import { isCommentResolved } from '@/features/review-panel/utils/comment-resolution'
import { hasActiveRange } from '@/features/review-panel/utils/has-active-range'
import { resetMeta } from '../../../helpers/reset-meta'

function rangesWithComment(resolved: boolean) {
  return {
    docId: 'doc-1',
    changes: [],
    comments: [
      {
        id: 'comment-1',
        op: { p: 0, c: 'text', t: 'thread-1' },
        snapshotRange: { pos: 0, length: 4 },
        resolved,
      },
    ],
  } as any
}

function threadsWithResolved(resolved: boolean) {
  return {
    'thread-1': { resolved, messages: [] },
  } as any
}

describe('comment resolution', function () {
  afterEach(function () {
    resetMeta()
  })

  it('uses the history comment state instead of the chat thread state', function () {
    window.metaAttributesCache.set('ol-otMigrationStage', 11)

    expect(
      isCommentResolved({ resolved: true }, { resolved: false })
    ).to.equal(true)
    expect(
      isCommentResolved({ resolved: false }, { resolved: true })
    ).to.equal(false)

    expect(
      hasActiveRange(
        rangesWithComment(true),
        threadsWithResolved(false)
      )
    ).to.equal(false)
    expect(
      hasActiveRange(
        rangesWithComment(false),
        threadsWithResolved(true)
      )
    ).to.equal(true)
  })

  it('uses the chat thread state outside history', function () {
    window.metaAttributesCache.set('ol-otMigrationStage', 0)

    expect(
      isCommentResolved({ resolved: false }, { resolved: true })
    ).to.equal(true)
    expect(
      isCommentResolved({ resolved: true }, { resolved: false })
    ).to.equal(false)

    expect(
      hasActiveRange(
        rangesWithComment(false),
        threadsWithResolved(true)
      )
    ).to.equal(false)
    expect(
      hasActiveRange(
        rangesWithComment(true),
        threadsWithResolved(false)
      )
    ).to.equal(true)
  })
})
