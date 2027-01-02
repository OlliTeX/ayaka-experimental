import { expect } from 'chai'

import { getHueForId } from '@/shared/utils/colors'

describe('colors', function () {
  describe('getHueForId', function () {
    it('generates a hue based on the id', function () {
      expect(getHueForId('59ad79f46337430b3d37cb9e')).to.equal(146)
      expect(getHueForId('20ad79f46337430b3d37cb9f')).to.equal(183)
    })
  })
})
