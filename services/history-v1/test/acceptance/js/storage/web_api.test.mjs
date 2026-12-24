import { expect } from 'chai'
import { splitTrackedChangeActions } from '../../../../storage/lib/web_api.ts'

const RESOLVER = '65a0000000000000000000a0'
const FIRST = '65a0000000000000000000a1'
const SECOND = '65a0000000000000000000a2'

function preview(slice, userId) {
  return {
    sectionPath: [],
    startLine: 1,
    changes: [{ i: slice, p: 0 }],
    slice,
    sliceStart: 0,
    userIds: [userId],
  }
}

function action(type, pathname, previews) {
  return {
    type,
    userId: RESOLVER,
    pathname,
    changeContributors: [...new Set(previews.flatMap(p => p.userIds))],
    previews,
  }
}

const previewBytes = Buffer.byteLength(
  JSON.stringify(preview('x'.repeat(100), FIRST))
)

describe('splitTrackedChangeActions', function () {
  it('sends actions that fit together in one request', function () {
    const actions = [
      action('accept', 'main.tex', [preview('x'.repeat(100), FIRST)]),
      action('reject', 'intro.tex', [preview('y'.repeat(100), SECOND)]),
    ]

    expect(splitTrackedChangeActions(actions, 2 * previewBytes)).to.deep.equal([
      actions,
    ])
  })

  it('starts a new request when the next action would not fit', function () {
    const actions = [
      action('accept', 'main.tex', [preview('x'.repeat(100), FIRST)]),
      action('reject', 'intro.tex', [preview('y'.repeat(100), SECOND)]),
    ]

    expect(
      splitTrackedChangeActions(actions, 2 * previewBytes - 1)
    ).to.deep.equal([[actions[0]], [actions[1]]])
  })

  it('splits the previews of one action, each part naming its own contributors', function () {
    const first = preview('x'.repeat(100), FIRST)
    const second = preview('y'.repeat(100), SECOND)

    const requests = splitTrackedChangeActions(
      [action('accept', 'main.tex', [first, second])],
      previewBytes
    )

    expect(requests).to.deep.equal([
      [action('accept', 'main.tex', [first])],
      [action('accept', 'main.tex', [second])],
    ])
  })

  it('sends a preview larger than the limit in a request of its own', function () {
    const small = preview('x', FIRST)
    const large = preview('y'.repeat(1000), SECOND)

    const requests = splitTrackedChangeActions(
      [action('accept', 'main.tex', [small, large])],
      previewBytes
    )

    expect(requests).to.deep.equal([
      [action('accept', 'main.tex', [small])],
      [action('accept', 'main.tex', [large])],
    ])
  })
})
