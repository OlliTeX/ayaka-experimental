import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Worker } from 'node:worker_threads'
import { DiffWorkerPool } from '../../lib/diff_worker_pool.ts'
import { computeDiffs } from '../../lib/compute_diffs.ts'

describe('DiffWorkerPool', function () {
  let pool: DiffWorkerPool | undefined

  afterEach(async function () {
    await pool?.close()
    pool = undefined
    vi.unstubAllEnvs()
  })

  it('computes the diff computeDiffs computes inline', async function () {
    pool = new DiffWorkerPool(1)
    const before = 'the quick brown fox\njumps over\nthe lazy dog\n'
    const after = 'the quick red fox\njumps over\nthe sleepy dog\nand more\n'
    expect(await pool.diff(before, after)).to.deep.equal(
      computeDiffs(before, after)
    )
  })

  it('answers each caller with its own diff', async function () {
    pool = new DiffWorkerPool(2)
    const pairs = Array.from({ length: 10 }, (_, i) => [
      `before ${i}`,
      `after ${i} ${'x'.repeat(i)}`,
    ])
    const results = await Promise.all(
      pairs.map(([before, after]) => pool!.diff(before, after))
    )
    expect(results).to.deep.equal(
      pairs.map(([before, after]) => computeDiffs(before, after))
    )
  })

  it('fails the diffs of a worker that dies, and starts another', async function () {
    pool = new DiffWorkerPool(1)
    await pool.diff('a', 'b')
    const { worker } = (pool as unknown as { slots: Array<{ worker: Worker }> })
      .slots[0]
    const lost = pool.diff('x'.repeat(200_000), 'y'.repeat(200_000))
    await worker.terminate()
    await expect(lost).to.be.rejectedWith(/exited/)
    expect(await pool.diff('a', 'b')).to.deep.equal(computeDiffs('a', 'b'))
  })

  it('refuses work once closed', async function () {
    pool = new DiffWorkerPool(1)
    await pool.close()
    await expect(pool.diff('a', 'b')).to.be.rejectedWith(/closed/)
  })

  describe('getDiffWorkerPool', function () {
    it('diffs inline where SYNC_DIFF_WORKERS is 0', async function () {
      vi.stubEnv('SYNC_DIFF_WORKERS', '0')
      vi.resetModules()
      const { getDiffWorkerPool } =
        await import('../../lib/diff_worker_pool.ts')
      expect(getDiffWorkerPool()).to.equal(null)
    })

    it('gives one pool per process', async function () {
      vi.stubEnv('SYNC_DIFF_WORKERS', '1')
      vi.resetModules()
      const { getDiffWorkerPool } =
        await import('../../lib/diff_worker_pool.ts')
      pool = getDiffWorkerPool()!
      expect(pool).to.be.instanceOf(Object)
      expect(getDiffWorkerPool()).to.equal(pool)
    })
  })
})
