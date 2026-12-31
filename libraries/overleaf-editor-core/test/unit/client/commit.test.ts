import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import sinon from 'sinon'
import type { SinonFakeTimers, SinonStub } from 'sinon'

import type * as EditorCore from '../../../index.ts'
import type { Change, Snapshot } from '../../../index.ts'
import type { HistoryV1Client } from '../../../lib/client/client.ts'
import type * as CommitModule from '../../../lib/client/commit.ts'
import type * as Errors from '../../../lib/client/errors.ts'
import type { RawChange } from '../../../lib/types.ts'

const HISTORY_ID = '123'
const PROJECT_ID = '65b9d7fb2a1b2c3d4e5f6a70'
const USER_ID = '65b9d7fb2a1b2c3d4e5f6a7b'

describe('commitWithRebuild', function () {
  let core: typeof EditorCore
  let commitWithRebuild: typeof CommitModule.commitWithRebuild
  let errors: typeof Errors
  let onConflict: SinonStub
  let client: { submitChanges: SinonStub; getAllChangesSince: SinonStub }
  let snapshot: Snapshot
  let build: SinonStub
  let clock: SinonFakeTimers | undefined

  beforeEach(async function () {
    onConflict = sinon.stub()
    core = await import('../../../index.ts')
    ;({ commitWithRebuild } = await import('../../../lib/client/commit.ts'))
    errors = await import('../../../lib/client/errors.ts')

    client = {
      submitChanges: sinon.stub().resolves({ status: 'created' }),
      getAllChangesSince: sinon.stub().resolves([]),
    }
    snapshot = new core.Snapshot()
    build = sinon.stub().callsFake(async () => ({
      operations: [
        core.Operation.addFile('main.tex', core.File.fromString('ours')),
      ],
      status: 'applied',
    }))
  })

  afterEach(function () {
    clock?.restore()
    clock = undefined
  })

  function commit(overrides: Partial<CommitModule.CommitOptions> = {}) {
    return commitWithRebuild(
      client as unknown as HistoryV1Client,
      {
        historyId: HISTORY_ID,
        projectId: PROJECT_ID,
        snapshot,
        version: 7,
        origin: new core.Origin('github'),
        authors: [],
        onConflict,
        attemptTimeoutMs: 60_000,
        ...overrides,
      },
      'blob store',
      build
    )
  }

  function submitted(n = 0): RawChange {
    return client.submitChanges.getCall(n).args[1][0]
  }

  function rejected(httpStatus: number) {
    return {
      status: 'rejected',
      httpStatus,
      err: new Error(`history answered ${httpStatus}`),
    }
  }

  function othersChange(pathname = 'other.tex'): RawChange {
    return new core.Change(
      [core.Operation.addFile(pathname, core.File.fromString('theirs'))],
      new Date('2025-01-02T03:04:05.678Z'),
      [],
      new core.Origin('editor'),
      [USER_ID]
    ).toRaw()
  }

  it('commits at the version given and reports the version after it', async function () {
    const result = await commit()
    expect(result).to.deep.equal({ status: 'applied', version: 8 })
    expect(client.submitChanges).to.have.been.calledOnceWith(
      HISTORY_ID,
      sinon.match.array,
      7,
      { projectId: PROJECT_ID, timeoutMs: 60_000 }
    )
    expect(build).to.have.been.calledOnceWith({
      snapshot,
      changes: [],
      blobStore: 'blob store',
    })
  })

  it('records the origin and the authors on the change', async function () {
    await commit({ origin: new core.Origin('github'), authors: [USER_ID] })
    expect(submitted().origin).to.deep.equal({ kind: 'github' })
    expect(submitted().v2Authors).to.deep.equal([USER_ID])
  })

  it('commits nothing when the build has nothing to do', async function () {
    build.resolves({ operations: [], status: 'noop' })
    expect(await commit()).to.deep.equal({ status: 'noop', version: 7 })
    expect(client.submitChanges).not.to.have.been.called
  })

  describe('when someone else got there first', function () {
    beforeEach(function () {
      client.submitChanges.onFirstCall().resolves(rejected(422))
      client.getAllChangesSince.onFirstCall().resolves([othersChange()])
    })

    it('rebuilds on top of what landed and commits after it', async function () {
      const result = await commit()
      expect(result).to.deep.equal({ status: 'applied', version: 9 })
      expect(client.getAllChangesSince).to.have.been.calledWith(HISTORY_ID, 7)
      expect(client.submitChanges.getCall(1).args[2]).to.equal(8)
    })

    it('hands the build the changes that landed, applied to the snapshot', async function () {
      await commit()
      const { changes } = build.getCall(1).args[0]
      expect(changes.map((c: Change) => c.toRaw())).to.deep.equal([
        othersChange(),
      ])
      expect(snapshot.getFile('other.tex')).to.exist
    })

    it('tells the caller about the rebuild', async function () {
      await commit()
      expect(onConflict).to.have.been.calledOnce
    })
  })

  it('reports a 422 with nothing landed as history refusing the change', async function () {
    const refusal = rejected(422)
    client.submitChanges.resolves(refusal)
    const err = await commit().catch(err => err)
    expect(err).to.be.instanceOf(errors.CommitRejectedError)
    expect(err.info.httpStatus).to.equal(422)
    expect(err.cause).to.equal(refusal.err)
    expect(client.submitChanges).to.have.been.calledOnce
  })

  it('reports any other refusal without reading back', async function () {
    const refusal = rejected(413)
    client.submitChanges.resolves(refusal)
    const err = await commit().catch(err => err)
    expect(err).to.be.instanceOf(errors.CommitRejectedError)
    expect(err.info.httpStatus).to.equal(413)
    expect(err.cause).to.equal(refusal.err)
    expect(client.getAllChangesSince).not.to.have.been.called
  })

  it('lets a credentials error through', async function () {
    const credentials = new Error('history rejected the credentials')
    client.submitChanges.rejects(credentials)
    await expect(commit()).to.be.rejectedWith(credentials)
  })

  it('gives up at once with what history failed with when it does not answer', async function () {
    const lostResponse = new Error('timeout')
    client.submitChanges.resolves({ status: 'ambiguous', err: lostResponse })
    const err = await commit().catch(err => err)
    expect(err).to.equal(lostResponse)
    expect(client.getAllChangesSince).not.to.have.been.called
    expect(client.submitChanges).to.have.been.calledOnce
  })

  it('gives up after as many rebuilds as allowed, with the last refusal', async function () {
    const refusals = Array.from({ length: 10 }, () => rejected(422))
    refusals.forEach((refusal, i) =>
      client.submitChanges.onCall(i).resolves(refusal)
    )
    let n = 0
    client.getAllChangesSince.callsFake(async () => [
      othersChange(`other-${n++}.tex`),
    ])
    const err = await commit().catch(err => err)
    expect(err).to.be.instanceOf(errors.TooManyCommitAttemptsError)
    expect(err.cause).to.equal(refusals[9].err)
    expect(build).to.have.callCount(10)
  })

  describe('with one attempt, for a writer to which a moved base is fatal', function () {
    it('gives up on the first change to land before it, without rebuilding', async function () {
      client.submitChanges.onFirstCall().resolves(rejected(422))
      client.getAllChangesSince.onFirstCall().resolves([othersChange()])

      const err = await commit({ maxAttempts: 1 }).catch(err => err)

      expect(err).to.be.instanceOf(errors.TooManyCommitAttemptsError)
      expect(err.info.version).to.equal(8)
      expect(snapshot.getFile('other.tex')).to.exist
      expect(build).to.have.been.calledOnce
      expect(client.submitChanges).to.have.been.calledOnce
    })
  })

  describe('deadline', function () {
    it('sends nothing once the deadline has passed', async function () {
      const err = await commit({ deadline: new Date(Date.now() - 1) }).catch(
        err => err
      )
      expect(err).to.be.instanceOf(errors.CommitDeadlineError)
      expect(client.submitChanges).not.to.have.been.called
    })

    it('cuts a send short to end by the deadline', async function () {
      clock = sinon.useFakeTimers({ toFake: ['Date'] })
      await commit({ deadline: new Date(Date.now() + 5_000) })
      expect(client.submitChanges.getCall(0).args[3].timeoutMs).to.equal(5_000)
    })
  })
})
