import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import Path from 'node:path'

const MODULE_PATH = Path.join(
  import.meta.dirname,
  '../../../../app/src/Features/SplitTests/SplitTestUserGetter'
)

const PROGRAM_FIELDS = {
  analyticsId: 1,
  alphaProgram: 1,
  betaProgram: 1,
  labsProgram: 1,
  labsExperiments: 1,
}

describe('SplitTestUserGetter', function () {
  let SplitTestUserGetter

  beforeEach(async () => {
    vi.doMock('../../../../app/src/Features/User/UserGetter', () => ({
      default: { promises: { getUser: sinon.stub().resolves(null) } },
    }))

    SplitTestUserGetter = (await import(MODULE_PATH)).default
  })

  describe('getFullProjection', function () {
    it('projects every split test assignment', function () {
      expect(SplitTestUserGetter.getFullProjection()).to.deep.equal({
        ...PROGRAM_FIELDS,
        splitTests: 1,
      })
    })
  })

  describe('_getProjection', function () {
    it('projects only the named split tests', function () {
      expect(
        SplitTestUserGetter._getProjection(['dependent-test', 'prereq-flag'])
      ).to.deep.equal({
        ...PROGRAM_FIELDS,
        'splitTests.dependent-test': 1,
        'splitTests.prereq-flag': 1,
      })
    })
  })
})
