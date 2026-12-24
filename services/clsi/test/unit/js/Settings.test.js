import { createRequire } from 'node:module'
import os from 'node:os'
import sinon from 'sinon'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const SETTINGS_PATH = require.resolve('../../../config/settings.defaults.cjs')

describe('settings.defaults', () => {
  afterEach(() => {
    sinon.restore()
    delete require.cache[SETTINGS_PATH]
  })

  function loadSettings(hostname) {
    sinon.stub(os, 'hostname').returns(hostname)
    delete require.cache[SETTINGS_PATH]
    return require(SETTINGS_PATH)
  }

  describe('clsiServerId', () => {
    it('should strip the container suffix from the hostname', () => {
      const settings = loadSettings('clsi-pre-emp-c3d-b-f-abcd-ctr')
      expect(settings.apis.clsi.clsiServerId).to.equal(
        'clsi-pre-emp-c3d-b-f-abcd'
      )
    })

    it('should keep a "-ctr" in the instance name', () => {
      const settings = loadSettings('clsi-pre-emp-c3d-b-f-ctr1-ctr')
      expect(settings.apis.clsi.clsiServerId).to.equal(
        'clsi-pre-emp-c3d-b-f-ctr1'
      )
    })
  })
})
