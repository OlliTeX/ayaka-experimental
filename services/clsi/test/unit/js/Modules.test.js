import { vi, expect, describe, beforeEach, it } from 'vitest'

const MODULE_PATH = '../../../app/js/Modules.js'

// module names are resolved under services/clsi/modules
const FIXTURES = '../test/unit/js/fixtures/modules'
const UPPER = `${FIXTURES}/upper`
const EXCLAIM = `${FIXTURES}/exclaim`
const FAILING = `${FIXTURES}/failing`
const OPTION = `${FIXTURES}/option`
const SECOND_OPTION = `${FIXTURES}/second-option`

describe('Modules', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  async function load(clsiModules) {
    vi.doMock('@overleaf/settings', () => ({
      default: { clsiModules },
    }))
    return (await import(MODULE_PATH)).default
  }

  describe('with no module enabled', () => {
    it('should load no modules', async () => {
      const Modules = await load(undefined)
      expect(Modules.modules).to.deep.equal([])
    })

    it('should pass values through unchanged', async () => {
      const Modules = await load([])
      expect(Modules.applySync('latexCommand', ['latexmk'])).to.deep.equal([
        'latexmk',
      ])
      expect(
        await Modules.apply('compileEnvironment', { A: '1' })
      ).to.deep.equal({ A: '1' })
      await Modules.notify('init')
      Modules.notifySync('init')
    })
  })

  describe('with modules enabled', () => {
    it('should load them in the order listed', async () => {
      const Modules = await load([UPPER, EXCLAIM])
      expect(Modules.modules.map(m => m.name)).to.deep.equal([
        'upper',
        'exclaim',
      ])
    })

    it('should pass the value through each handler in order, with the context', async () => {
      const Modules = await load([UPPER, EXCLAIM])
      expect(Modules.applySync('greet', 'hi', { suffix: '?' })).to.equal('HI?!')
      expect(await Modules.apply('greet', 'hi')).to.equal('HI!')
    })

    it('should skip modules without a handler for the hook', async () => {
      const Modules = await load([EXCLAIM])
      expect(Modules.applySync('unknownHook', 'hi')).to.equal('hi')
    })

    it('should notify each handler in order, with the context', async () => {
      const Modules = await load([UPPER, EXCLAIM])
      const context = { seen: [] }
      await Modules.notify('record', context)
      expect(context.seen).to.deep.equal(['upper', 'exclaim'])
    })

    it('should notify synchronous handlers in notifySync', async () => {
      const Modules = await load([UPPER])
      const context = { seen: [] }
      Modules.notifySync('record', context)
      expect(context.seen).to.deep.equal(['upper'])
    })

    it('should log a failing handler and run the others in notify', async () => {
      const Modules = await load([FAILING, UPPER])
      const context = { seen: [] }
      await Modules.notify('record', context)
      expect(context.seen).to.deep.equal(['upper'])
    })

    it('should log a failing handler and run the others in notifySync', async () => {
      const Modules = await load([FAILING, UPPER])
      const context = { seen: [] }
      Modules.notifySync('record', context)
      expect(context.seen).to.deep.equal(['upper'])
    })

    it('should reject an asynchronous handler in notifySync', async () => {
      const Modules = await load([EXCLAIM])
      expect(() => Modules.notifySync('record', { seen: [] })).to.throw(
        /module exclaim: hook record must be synchronous/
      )
    })

    it('should wait for asynchronous handlers in apply', async () => {
      const Modules = await load([UPPER, EXCLAIM])
      expect(await Modules.apply('count', 1)).to.equal(4)
    })

    it('should reject an asynchronous handler on a synchronous hook', async () => {
      const Modules = await load([UPPER])
      expect(() => Modules.applySync('badSync', 1)).to.throw(
        /module upper: hook badSync must be synchronous/
      )
    })

    it('should not leave the rejection of an asynchronous handler unhandled', async () => {
      const Modules = await load([UPPER])
      const unhandled = []
      const listener = reason => unhandled.push(reason)
      process.on('unhandledRejection', listener)
      try {
        expect(() => Modules.applySync('badSyncRejects', 1)).to.throw(
          /module upper: hook badSyncRejects must be synchronous/
        )
        await new Promise(resolve => setTimeout(resolve, 10))
      } finally {
        process.off('unhandledRejection', listener)
      }
      expect(unhandled).to.deep.equal([])
    })
  })

  // tested directly: vitest reports a throw while the modules load as uncaught
  describe('_checkRequires', () => {
    const upper = { name: 'upper' }
    const needsUpper = { name: 'needs-upper', requires: ['upper'] }

    it('should accept a module listed after the modules it requires', async () => {
      const Modules = await load([])
      expect(() => Modules._checkRequires([upper, needsUpper])).to.not.throw()
    })

    it('should reject a module listed before a module it requires', async () => {
      const Modules = await load([])
      expect(() => Modules._checkRequires([needsUpper, upper])).to.throw(
        /module needs-upper: requires module upper to be listed before it/
      )
    })

    it('should reject a module whose required module is not listed', async () => {
      const Modules = await load([])
      expect(() => Modules._checkRequires([needsUpper])).to.throw(
        /module needs-upper: requires module upper/
      )
    })
  })

  describe('optionsSchemaShape', () => {
    it('should be empty with no module enabled', async () => {
      const Modules = await load(undefined)
      expect(Modules.optionsSchemaShape).to.deep.equal({})
    })

    it('should be empty for modules without an optionsSchema', async () => {
      const Modules = await load([UPPER, EXCLAIM])
      expect(Modules.optionsSchemaShape).to.deep.equal({})
    })

    it('should merge the shapes of the loaded modules', async () => {
      const Modules = await load([UPPER, OPTION, SECOND_OPTION])
      expect(Object.keys(Modules.optionsSchemaShape)).to.deep.equal([
        'widgetCount',
        'gadgetName',
      ])
    })
  })
})
