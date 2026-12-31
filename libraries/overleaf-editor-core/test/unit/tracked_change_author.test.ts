import { expect, describe, it } from 'vitest'
import { namesAnotherTrackedChangeAuthor } from '../../lib/tracked_change_author.ts'

const USER = 'a'.repeat(24)
const OTHER = 'b'.repeat(24)
const TS = '2026-01-01T00:00:00.000Z'

describe('namesAnotherTrackedChangeAuthor', function () {
  it('accepts tracked changes the user made', function () {
    expect(
      namesAnotherTrackedChangeAuthor(
        [
          {
            textOperation: [
              3,
              { i: 'x', tracking: { type: 'insert', userId: USER, ts: TS } },
              { r: 2, tracking: { type: 'delete', userId: USER, ts: TS } },
            ],
          },
        ],
        USER
      )
    ).to.be.false
  })

  it('refuses a tracked insertion naming another user', function () {
    expect(
      namesAnotherTrackedChangeAuthor(
        [
          {
            textOperation: [
              { i: 'x', tracking: { type: 'insert', userId: OTHER, ts: TS } },
            ],
          },
        ],
        USER
      )
    ).to.be.true
  })

  it('refuses a tracked deletion naming another user', function () {
    expect(
      namesAnotherTrackedChangeAuthor(
        [
          {
            textOperation: [
              { r: 2, tracking: { type: 'delete', userId: OTHER, ts: TS } },
            ],
          },
        ],
        USER
      )
    ).to.be.true
  })

  it('checks every operation of a project-level change', function () {
    expect(
      namesAnotherTrackedChangeAuthor(
        [
          { pathname: 'a.tex', textOperation: ['plain'] },
          {
            pathname: 'b.tex',
            textOperation: [
              { i: 'x', tracking: { type: 'insert', userId: OTHER, ts: TS } },
            ],
          },
        ],
        USER
      )
    ).to.be.true
  })

  it('refuses any tracked change from an anonymous client', function () {
    expect(
      namesAnotherTrackedChangeAuthor(
        [
          {
            textOperation: [
              { i: 'x', tracking: { type: 'insert', userId: USER, ts: TS } },
            ],
          },
        ],
        null
      )
    ).to.be.true
  })

  it('accepts clearing tracking another user added', function () {
    expect(
      namesAnotherTrackedChangeAuthor(
        [{ textOperation: [{ r: 2, tracking: { type: 'none' } }] }],
        USER
      )
    ).to.be.false
  })

  it('accepts operations without tracking', function () {
    expect(
      namesAnotherTrackedChangeAuthor(
        [
          { pathname: 'a.tex', textOperation: ['plain', -3, { r: 1 }] },
          { pathname: 'new.tex', file: { hash: 'f'.repeat(40) } },
          { commentId: USER, ranges: [{ pos: 0, length: 1 }] },
        ],
        USER
      )
    ).to.be.false
  })
})
