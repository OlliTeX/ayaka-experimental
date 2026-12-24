import { vi, describe, it, expect, beforeEach } from 'vitest'
import Metrics from '@overleaf/metrics'
import Settings from '@overleaf/settings'
import * as CompileState from '../../../app/js/CompileState.js'

const NAME = 'a'.repeat(24) + '-' + 'b'.repeat(24)

const getBuilds = name =>
  new Map(CompileState.entries()).get(name)?.builds ?? []
const getEntry = name => new Map(CompileState.entries()).get(name)

describe('CompileState', () => {
  beforeEach(() => {
    for (const [name, entry] of [...CompileState.entries()]) {
      CompileState.clearUse(name, entry.lastUse)
      CompileState.removeBuilds(name, [
        ...entry.builds,
        ...entry.restoredBuilds,
      ])
    }
  })

  it('should return 0 for an unknown compile', () => {
    expect(CompileState.getLastUse(NAME)).to.equal(0)
  })

  it('should record the last use', () => {
    CompileState.recordUse(NAME, 1000)
    expect(CompileState.getLastUse(NAME)).to.equal(1000)
  })

  it('should keep the newest use', () => {
    CompileState.recordUse(NAME, 2000)
    CompileState.recordUse(NAME, 1000)
    expect(CompileState.getLastUse(NAME)).to.equal(2000)
  })

  it('should default to now', () => {
    const before = Date.now()
    CompileState.recordUse(NAME)
    expect(CompileState.getLastUse(NAME)).to.be.at.least(before)
  })

  it('should refuse a use at time 0, which means none', () => {
    expect(() => CompileState.recordUse(NAME, 0)).to.throw()
    expect([...CompileState.entries()]).to.deep.equal([])
  })

  it('should forget the use of a compile', () => {
    CompileState.recordUse(NAME, 1000)
    CompileState.clearUse(NAME, 1000)
    expect(CompileState.getLastUse(NAME)).to.equal(0)
    expect([...CompileState.entries()]).to.deep.equal([])
  })

  it('should keep a use newer than the one seen before the removal', () => {
    CompileState.recordUse(NAME, 1000)
    CompileState.recordUse(NAME, 2000)
    CompileState.clearUse(NAME, 1000)
    expect(CompileState.getLastUse(NAME)).to.equal(2000)
    expect(CompileState.isLastCompileOfProject(NAME)).to.equal(true)
  })

  describe('compiles of a project', () => {
    const PROJECT_ID = 'a'.repeat(24)

    it('should share the project cache between anonymous and per-user compiles', () => {
      CompileState.recordUse(PROJECT_ID, 1000)
      CompileState.recordUse(NAME, 1000)
      CompileState.recordUse(NAME, 2000)
      expect(CompileState.isLastCompileOfProject(PROJECT_ID)).to.equal(false)
      expect(CompileState.isLastCompileOfProject(NAME)).to.equal(false)
    })

    it('should give a submission a project cache of its own', () => {
      CompileState.recordUse(PROJECT_ID, 1000)
      CompileState.recordUse(`${PROJECT_ID}_v3`, 1000)
      expect(CompileState.isLastCompileOfProject(PROJECT_ID)).to.equal(true)
      expect(CompileState.isLastCompileOfProject(`${PROJECT_ID}_v3`)).to.equal(
        true
      )
    })

    it('should stop counting a compile once its use is cleared', () => {
      CompileState.recordUse(PROJECT_ID, 1000)
      CompileState.recordUse(NAME, 1000)
      CompileState.clearUse(NAME, 1000)
      CompileState.clearUse(NAME, 1000)
      expect(CompileState.isLastCompileOfProject(PROJECT_ID)).to.equal(true)
    })

    it('should record the count in a histogram', () => {
      vi.spyOn(Metrics, 'histogram')
      CompileState.recordUse(PROJECT_ID, 1000)
      CompileState.recordUse(NAME, 1000)
      CompileState.clearUse(NAME, 1000)
      const buckets = [0, 1, 2, 3, 4, 5, 10, 20]
      expect(Metrics.histogram.mock.calls).to.deep.equal([
        ['disk_cleanup_compiles_per_project', 1, buckets],
        ['disk_cleanup_compiles_per_project', 2, buckets],
        ['disk_cleanup_compiles_per_project', 1, buckets],
      ])
    })

    it('should count the compiles added and removed', () => {
      vi.spyOn(Metrics, 'inc')
      CompileState.recordUse(NAME, 1000)
      CompileState.recordUse(NAME, 2000)
      CompileState.clearUse(NAME, 2000)
      expect(Metrics.inc.mock.calls).to.deep.equal([
        [
          'disk_cleanup_state_changes',
          1,
          { path: 'compile', method: 'added', kind: 'user' },
        ],
        [
          'disk_cleanup_state_changes',
          1,
          { path: 'compile', method: 'removed', kind: 'user' },
        ],
      ])
    })
  })

  describe('output builds', () => {
    const buildAt = ts =>
      `${ts.toString(16).padStart(11, '0')}-0123456789abcdef`

    it('should have no oldest build without output builds', () => {
      expect(getBuilds(NAME)).to.deep.equal([])
    })

    it('should find the oldest build', () => {
      CompileState.addBuild(NAME, buildAt(2000))
      CompileState.addBuild(NAME, buildAt(1000))
      CompileState.addBuild(NAME, buildAt(3000))
      expect(getBuilds(NAME)[0]).to.equal(buildAt(1000))
      expect(getBuilds(NAME)).to.have.members([
        buildAt(1000),
        buildAt(2000),
        buildAt(3000),
      ])
    })

    it('should keep the builds sorted by age', () => {
      CompileState.addBuild(NAME, buildAt(2000))
      CompileState.addBuild(NAME, buildAt(3000))
      CompileState.addBuild(NAME, buildAt(1000))
      CompileState.addBuild(NAME, buildAt(2500))
      expect(getBuilds(NAME)).to.deep.equal([
        buildAt(1000),
        buildAt(2000),
        buildAt(2500),
        buildAt(3000),
      ])
    })

    it('should read the time of a build', () => {
      expect(CompileState.getBuildTime(buildAt(1000))).to.equal(1000)
    })

    it('should sort the builds made before a time before its key', () => {
      const key = CompileState.getBuildTimeKey(1000)
      expect(buildAt(999) < key).to.equal(true)
      expect(buildAt(1000) < key).to.equal(false)
    })

    it('should tell a conversion from a submission by its id', () => {
      const conversion = '7e0a3d1c-1f63-4d0c-9a52-2f4b8c6e5d10'
      const submission = `${'a'.repeat(24)}_v3`
      CompileState.addBuild(conversion, buildAt(1000))
      CompileState.addBuild(submission, buildAt(1000))
      const entries = new Map(CompileState.entries())
      expect(entries.get(conversion).kind).to.equal('conversion')
      expect(entries.get(submission).kind).to.equal('submission')
    })

    it('should record a build once', () => {
      CompileState.addBuild(NAME, buildAt(1000))
      CompileState.addBuild(NAME, buildAt(1000))
      expect(getBuilds(NAME)).to.deep.equal([buildAt(1000)])
    })

    it('should keep the output builds when forgetting the use', () => {
      CompileState.recordUse(NAME, 1000)
      CompileState.addBuild(NAME, buildAt(500))
      CompileState.clearUse(NAME, 1000)
      expect(getBuilds(NAME)[0]).to.equal(buildAt(500))
    })

    it('should keep the use when the output builds are gone', () => {
      CompileState.recordUse(NAME, 1000)
      CompileState.addBuild(NAME, buildAt(500))
      CompileState.removeBuilds(NAME, [buildAt(500)])
      expect(CompileState.getLastUse(NAME)).to.equal(1000)
      expect(getBuilds(NAME)).to.deep.equal([])
    })

    it('should count the builds added and removed', () => {
      vi.spyOn(Metrics, 'inc')
      CompileState.addBuild(NAME, buildAt(1000))
      CompileState.addBuild(NAME, buildAt(1000))
      CompileState.addSavedBuild(NAME, buildAt(2000), '0')
      CompileState.removeBuilds(NAME, [buildAt(1000), buildAt(3000)])
      const added = { path: 'build', method: 'added', kind: 'user' }
      const removed = { path: 'build', method: 'removed', kind: 'user' }
      expect(Metrics.inc.mock.calls).to.deep.equal([
        ['disk_cleanup_state_changes', 1, added],
        ['disk_cleanup_state_changes', 1, added],
        ['disk_cleanup_state_changes', 1, removed],
      ])
    })

    it('should forget a build', () => {
      CompileState.addBuild(NAME, buildAt(1000))
      CompileState.addBuild(NAME, buildAt(2000))
      CompileState.removeBuilds(NAME, [buildAt(1000)])
      expect(getBuilds(NAME)).to.deep.equal([buildAt(2000)])
      CompileState.removeBuilds(NAME, [buildAt(2000)])
      expect([...CompileState.entries()]).to.deep.equal([])
    })

    it('should tell whether other builds are recorded', () => {
      CompileState.addBuild(NAME, buildAt(1000))
      CompileState.addBuild(NAME, buildAt(2000))
      expect(CompileState.hasOtherBuilds(NAME, [buildAt(1000)])).to.equal(true)
      expect(
        CompileState.hasOtherBuilds(NAME, [buildAt(1000), buildAt(2000)])
      ).to.equal(false)
    })

    describe('addSavedBuild', () => {
      const PROJECT = 'a'.repeat(24)
      const cutoffKey = CompileState.getBuildTimeKey(5000)
      const addBuilds = (name, times) => {
        for (const ts of times) CompileState.addBuild(name, buildAt(ts))
      }

      it('should record the build', () => {
        CompileState.addSavedBuild(PROJECT, buildAt(6000), cutoffKey)
        expect(getBuilds(PROJECT)).to.deep.equal([buildAt(6000)])
      })

      it('should expire the builds past the maximum age by default', () => {
        const now = Date.now()
        const old = now - Settings.diskCleanup.outputMaxAgeMs - 1000
        addBuilds(PROJECT, [old, now - 1000])
        expect(CompileState.addSavedBuild(PROJECT, buildAt(now))).to.deep.equal(
          [buildAt(old)]
        )
      })

      it('should expire the builds made before the cutoff', () => {
        addBuilds(PROJECT, [1000])
        expect(
          CompileState.addSavedBuild(PROJECT, buildAt(6000), cutoffKey)
        ).to.deep.equal([buildAt(1000)])
      })

      it('should keep the newest three builds of a compile', () => {
        addBuilds(PROJECT, [6000, 7000, 8000])
        expect(
          CompileState.addSavedBuild(PROJECT, buildAt(9000), cutoffKey)
        ).to.deep.equal([buildAt(6000)])
      })

      it('should keep the newest two builds of a per-user compile', () => {
        addBuilds(NAME, [6000, 7000])
        expect(
          CompileState.addSavedBuild(NAME, buildAt(8000), cutoffKey)
        ).to.deep.equal([buildAt(6000)])
      })

      it('should keep the newest build of a submission', () => {
        const submission = `${PROJECT}_v3`
        addBuilds(submission, [6000])
        expect(
          CompileState.addSavedBuild(submission, buildAt(7000), cutoffKey)
        ).to.deep.equal([buildAt(6000)])
      })

      it('should keep the saved build, even when it is not the newest', () => {
        addBuilds(NAME, [8000, 9000])
        expect(
          CompileState.addSavedBuild(NAME, buildAt(6000), cutoffKey)
        ).to.deep.equal([buildAt(8000)])
      })

      it('should make no room for a build it has already', () => {
        addBuilds(NAME, [6000, 7000])
        expect(
          CompileState.addSavedBuild(NAME, buildAt(7000), cutoffKey)
        ).to.deep.equal([])
        expect(getBuilds(NAME)).to.deep.equal([buildAt(6000), buildAt(7000)])
      })

      it('should not expire a build it has already', () => {
        addBuilds(PROJECT, [1000])
        expect(
          CompileState.addSavedBuild(PROJECT, buildAt(1000), cutoffKey)
        ).to.deep.equal([])
      })
    })

    describe('restored builds', () => {
      const EDITOR_ID = '00000000-0000-0000-0000-000000000000'
      const restoredAt = ts => `${EDITOR_ID}-${buildAt(ts)}`

      it('should record a restored build apart from the saved builds', () => {
        CompileState.addRestoredBuild(NAME, restoredAt(1000))
        expect(getEntry(NAME).restoredBuilds).to.deep.equal([restoredAt(1000)])
        expect(getBuilds(NAME)).to.deep.equal([])
      })

      it('should drop the entry with the last restored build', () => {
        CompileState.addRestoredBuild(NAME, restoredAt(1000))
        CompileState.removeBuilds(NAME, [restoredAt(1000)])
        expect([...CompileState.entries()]).to.deep.equal([])
      })

      it('should keep one restored build', () => {
        expect(
          CompileState.addRestoredBuild(NAME, restoredAt(2000))
        ).to.deep.equal([])
        expect(
          CompileState.addRestoredBuild(NAME, restoredAt(1000))
        ).to.deep.equal([restoredAt(2000)])
      })

      it('should expire none for a restored build recorded already', () => {
        CompileState.addRestoredBuild(NAME, restoredAt(1000))
        expect(
          CompileState.addRestoredBuild(NAME, restoredAt(1000))
        ).to.deep.equal([])
        expect(getEntry(NAME).restoredBuilds).to.deep.equal([restoredAt(1000)])
      })

      it('should keep the earlier restored builds until they are removed', () => {
        CompileState.addRestoredBuild(NAME, restoredAt(1000))
        CompileState.addRestoredBuild(NAME, restoredAt(2000))
        CompileState.addRestoredBuild(NAME, restoredAt(1000))
        expect(getEntry(NAME).restoredBuilds).to.deep.equal([
          restoredAt(1000),
          restoredAt(2000),
        ])
      })

      it('should not push out saved builds', () => {
        CompileState.addBuild(NAME, buildAt(2000))
        CompileState.addBuild(NAME, buildAt(3000))
        expect(
          CompileState.addRestoredBuild(NAME, restoredAt(1000))
        ).to.deep.equal([])
        expect(getBuilds(NAME)).to.deep.equal([buildAt(2000), buildAt(3000)])
      })

      it('should keep a restored build of a saved build apart', () => {
        CompileState.addBuild(NAME, buildAt(1000))
        CompileState.addRestoredBuild(NAME, restoredAt(1000))
        expect(getBuilds(NAME)).to.deep.equal([buildAt(1000)])
        expect(getEntry(NAME).restoredBuilds).to.deep.equal([restoredAt(1000)])
      })

      it('should discard the restored builds with a saved build', () => {
        CompileState.addRestoredBuild(NAME, restoredAt(1000))
        expect(
          CompileState.addSavedBuild(NAME, buildAt(1000), '0')
        ).to.deep.equal([restoredAt(1000)])
      })

      it('should count restored builds among the other builds', () => {
        CompileState.addRestoredBuild(NAME, restoredAt(1000))
        expect(CompileState.hasOtherBuilds(NAME, [])).to.equal(true)
        expect(CompileState.hasOtherBuilds(NAME, [restoredAt(1000)])).to.equal(
          false
        )
      })

      it('should count the restored builds added and removed', () => {
        vi.spyOn(Metrics, 'inc')
        CompileState.addRestoredBuild(NAME, restoredAt(1000))
        CompileState.removeBuilds(NAME, [restoredAt(1000)])
        expect(Metrics.inc.mock.calls).to.deep.equal([
          [
            'disk_cleanup_state_changes',
            1,
            { path: 'restored-build', method: 'added', kind: 'user' },
          ],
          [
            'disk_cleanup_state_changes',
            1,
            { path: 'restored-build', method: 'removed', kind: 'user' },
          ],
        ])
      })
    })
  })
})
