import { expect } from 'chai'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import sinon from 'sinon'
import { Collection } from 'mongodb'
import Metrics from '@overleaf/metrics'
import logger from '@overleaf/logger'
import {
  loopRpoMetrics,
  measureRpoMetrics,
} from '../../../../backupVerifier/ProjectMetrics.ts'

describe('backup RPO measurements', function () {
  let countDocuments
  let gauge

  beforeEach(function () {
    countDocuments = sinon.stub(Collection.prototype, 'countDocuments')
    gauge = sinon.stub(Metrics, 'gauge')
  })

  afterEach(function () {
    sinon.restore()
  })

  it('records the success time after both measurements succeed', async function () {
    countDocuments.onFirstCall().resolves(2)
    countDocuments.onSecondCall().resolves(3)
    sinon.stub(Date, 'now').returns(1_800_000_000_000)

    await measureRpoMetrics()

    expect(gauge.callCount).to.equal(3)
    expect(gauge.firstCall.args).to.deep.equal([
      'backup_verification_pending_changes',
      2,
    ])
    expect(gauge.secondCall.args).to.deep.equal([
      'backup_verification_never_backed_up',
      3,
    ])
    expect(gauge.thirdCall.args).to.deep.equal([
      'backup_verification_rpo_last_success_timestamp_seconds',
      1_800_000_000,
    ])
  })

  it('keeps the previous success time on failure and updates it on recovery', async function () {
    countDocuments.resolves(0)
    countDocuments.onCall(2).rejects(new Error('database unavailable'))
    const now = sinon.stub(Date, 'now').returns(1_800_000_000_000)
    const successTime = gauge.withArgs(
      'backup_verification_rpo_last_success_timestamp_seconds'
    )

    await measureRpoMetrics()
    now.returns(1_800_000_060_000)
    await assert.rejects(measureRpoMetrics(), /database unavailable/)
    expect(successTime.callCount).to.equal(1)
    expect(successTime.firstCall.args[1]).to.equal(1_800_000_000)

    now.returns(1_800_000_120_000)
    await measureRpoMetrics()
    expect(successTime.callCount).to.equal(2)
    expect(successTime.secondCall.args[1]).to.equal(1_800_000_120)
  })

  describe('refresh loop', function () {
    let clock
    let shutdownEmitter

    beforeEach(function () {
      clock = sinon.useFakeTimers()
      shutdownEmitter = new EventEmitter()
      countDocuments.resolves(0)
    })

    afterEach(function () {
      shutdownEmitter.emit('shutdown')
    })

    it('does not overlap measurements and waits 30 seconds after completion', async function () {
      let finishFirstCount
      countDocuments.onFirstCall().returns(
        new Promise(resolve => {
          finishFirstCount = resolve
        })
      )
      loopRpoMetrics(shutdownEmitter)

      await clock.tickAsync(30_000)
      expect(countDocuments.callCount).to.equal(1)
      await clock.tickAsync(120_000)
      expect(countDocuments.callCount).to.equal(1)

      finishFirstCount(0)
      await clock.tickAsync(0)
      expect(countDocuments.callCount).to.equal(2)
      await clock.tickAsync(29_999)
      expect(countDocuments.callCount).to.equal(2)
      await clock.tickAsync(1)
      expect(countDocuments.callCount).to.equal(4)
    })

    it('retries after a failure', async function () {
      const warn = sinon.stub(logger, 'warn')
      countDocuments.onFirstCall().rejects(new Error('database unavailable'))
      loopRpoMetrics(shutdownEmitter)

      await clock.tickAsync(30_000)
      expect(countDocuments.callCount).to.equal(1)
      expect(warn.calledOnce).to.equal(true)
      await clock.tickAsync(30_000)
      expect(countDocuments.callCount).to.equal(3)
      expect(
        gauge.calledWith(
          'backup_verification_rpo_last_success_timestamp_seconds'
        )
      ).to.equal(true)
    })

    it('does not start a scheduled measurement after shutdown', async function () {
      loopRpoMetrics(shutdownEmitter)
      shutdownEmitter.emit('shutdown')

      await clock.tickAsync(60_000)
      expect(countDocuments.callCount).to.equal(0)
    })

    it('does not reschedule an in-flight measurement after shutdown', async function () {
      let finishFirstCount
      countDocuments.onFirstCall().returns(
        new Promise(resolve => {
          finishFirstCount = resolve
        })
      )
      loopRpoMetrics(shutdownEmitter)
      await clock.tickAsync(30_000)
      shutdownEmitter.emit('shutdown')
      finishFirstCount(0)

      await clock.tickAsync(120_000)
      expect(countDocuments.callCount).to.equal(2)
    })
  })

  for (const failedCall of [0, 1]) {
    it(`does not record a success time when measurement ${failedCall + 1} fails`, async function () {
      countDocuments.resolves(0)
      countDocuments
        .onCall(failedCall)
        .rejects(new Error('database unavailable'))

      await assert.rejects(measureRpoMetrics(), /database unavailable/)

      expect(
        gauge.calledWith(
          'backup_verification_rpo_last_success_timestamp_seconds'
        )
      ).to.equal(false)
    })
  }
})
