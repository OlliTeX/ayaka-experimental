import { useState } from 'react'
import OLTooltip from '@/shared/components/ol/ol-tooltip'

describe('<OLTooltip />', function () {
  it('calls the bound handler and blur then hides text on click', function () {
    const clickHandler = cy.stub().as('clickHandler')
    const blurHandler = cy.stub().as('blurHandler')
    const description = 'foo'
    const btnText = 'Click me!'

    cy.mount(
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100vh',
        }}
      >
        <OLTooltip id="abc" description={description}>
          <button onClick={clickHandler} onBlur={blurHandler}>
            {btnText}
          </button>
        </OLTooltip>
      </div>
    )

    cy.findByRole('button', { name: btnText }).as('button')
    cy.get('@button').trigger('mouseover')
    cy.findByRole('tooltip').should('have.text', description)
    cy.get('@button').click()
    cy.get('@clickHandler').should('have.been.calledOnce')
    cy.get('@blurHandler').should('have.been.calledOnce')
    cy.findByRole('tooltip').should('not.exist')
  })

  it('keeps focus on the button after a keyboard click', function () {
    const clickHandler = cy.stub().as('clickHandler')
    const description = 'foo'
    const btnText = 'Click me!'

    cy.mount(
      <OLTooltip id="abc" description={description}>
        <button onClick={clickHandler}>{btnText}</button>
      </OLTooltip>
    )

    cy.findByRole('button', { name: btnText }).as('button')
    cy.get('@button').focus()
    cy.findByRole('tooltip').should('have.text', description)
    // A native click has detail 0, like a click triggered from the keyboard
    cy.get('@button').then($button => $button[0].click())
    cy.get('@clickHandler').should('have.been.calledOnce')
    cy.findByRole('tooltip').should('not.exist')
    cy.get('@button').should('have.focus')
  })

  it('hides the tooltip when Escape key is pressed', function () {
    const description = 'Press Escape to close'
    const btnText = 'Hover me!'

    cy.mount(
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100vh',
        }}
      >
        <OLTooltip id="esc" description={description}>
          <button>{btnText}</button>
        </OLTooltip>
      </div>
    )

    cy.findByRole('button', { name: btnText }).as('button')
    cy.get('@button').trigger('mouseover')
    cy.findByRole('tooltip').should('have.text', description)
    cy.get('@button').trigger('mouseout')
    cy.get('@button').focus()
    cy.findByRole('tooltip').should('have.text', description)
    cy.get('body').type('{esc}')
    cy.findByRole('tooltip').should('not.exist')
  })

  it('does not re-show the tooltip when the hidden prop transitions from true to false', function () {
    const description = 'tooltip content'

    function Wrapper() {
      const [hidden, setHidden] = useState(false)
      return (
        <OLTooltip id="abc" description={description} hidden={hidden}>
          <button onClick={() => setHidden(h => !h)}>button</button>
        </OLTooltip>
      )
    }

    cy.mount(
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100vh',
        }}
      >
        <Wrapper />
      </div>
    )

    cy.findByRole('button', { name: 'button' }).as('tooltip-btn')
    cy.get('@tooltip-btn').trigger('mouseover')
    cy.findByRole('tooltip').should('have.text', description)
    cy.get('@tooltip-btn').click()
    cy.findByRole('tooltip').should('not.exist')
    cy.get('@tooltip-btn').trigger('mouseout')
    cy.get('@tooltip-btn').click()
    cy.findByRole('tooltip').should('not.exist')
    cy.get('@tooltip-btn').trigger('mouseover')
    cy.findByRole('tooltip').should('have.text', description)
  })

  it('describes the trigger before the delayed tooltip is shown', function () {
    cy.mount(
      <OLTooltip
        id="delayed"
        description="More info"
        overlayProps={{ delay: 5000 }}
      >
        <button>Labs</button>
      </OLTooltip>
    )

    cy.findByRole('button', { name: 'Labs' }).focus()
    cy.findByRole('button', { name: 'Labs', description: 'More info' })
    cy.findByRole('tooltip').should('not.exist')
  })

  it('describes the trigger with the accessible description when the tooltip is JSX', function () {
    cy.mount(
      <OLTooltip
        id="jsx"
        description={
          <>
            <div>Labs</div>
            <div>More info</div>
          </>
        }
        accessibleDescription="More info"
        overlayProps={{ delay: 5000 }}
      >
        <button>Labs</button>
      </OLTooltip>
    )

    cy.findByRole('button', { name: 'Labs' }).focus()
    cy.findByRole('button', { name: 'Labs', description: 'More info' })
    cy.findByRole('tooltip').should('not.exist')
  })

  it('names the trigger with a label tooltip without describing it', function () {
    cy.mount(
      <OLTooltip id="label" type="label" description="Copy">
        <button>
          <span aria-hidden>icon</span>
        </button>
      </OLTooltip>
    )

    cy.findByRole('button', { name: 'Copy', description: '' }).trigger(
      'mouseover'
    )
    cy.findByRole('tooltip').should('have.text', 'Copy')
    cy.findByRole('button', { name: 'Copy', description: '' })
  })

  it('names the trigger with a label tooltip and describes it with the shortcut', function () {
    cy.mount(
      <OLTooltip id="label" type="label" description="Bold" shortcut="Ctrl+B">
        <button>
          <span aria-hidden>icon</span>
        </button>
      </OLTooltip>
    )

    cy.findByRole('button', { name: 'Bold', description: 'Ctrl+B' }).trigger(
      'mouseover'
    )
    cy.findByRole('tooltip').should('have.text', 'Bold (Ctrl+B)')
    cy.findByRole('button', { name: 'Bold', description: 'Ctrl+B' })
  })

  it('spells out shortcut glyphs in the description but not the tooltip', function () {
    cy.mount(
      <OLTooltip id="label" type="label" description="Zoom out" shortcut="⇧⌘-">
        <button>
          <span aria-hidden>icon</span>
        </button>
      </OLTooltip>
    )

    cy.findByRole('button', {
      name: 'Zoom out',
      description: 'Shift Command minus',
    }).trigger('mouseover')
    cy.findByRole('tooltip').should('have.text', 'Zoom out (⇧⌘-)')
  })

  it('keeps the label when the tooltip is hidden', function () {
    cy.mount(
      <OLTooltip id="label" type="label" description="Copy" hidden>
        <button>
          <span aria-hidden>icon</span>
        </button>
      </OLTooltip>
    )

    cy.findByRole('button', { name: 'Copy' })
  })

  it('does not stay visible after being hidden while a show was pending', function () {
    const description = 'Menu tooltip'

    function MenuButton() {
      const [open, setOpen] = useState(false)
      return (
        <div style={{ padding: 100 }}>
          <OLTooltip id="menu" description={description} hidden={open}>
            <button
              onMouseDown={event => event.preventDefault()}
              onClick={() => setOpen(true)}
            >
              Open
            </button>
          </OLTooltip>
          <button onClick={() => setOpen(false)}>Close</button>
        </div>
      )
    }

    cy.mount(<MenuButton />)

    cy.clock()
    cy.findByRole('button', { name: 'Open' }).trigger('mouseover')
    cy.findByRole('button', { name: 'Open' }).click()
    cy.tick(500)
    cy.findByRole('button', { name: 'Open' }).trigger('mouseout')
    cy.tick(500)
    cy.findByRole('button', { name: 'Close' }).click()
    cy.tick(500)
    cy.findByRole('tooltip').should('not.exist')
  })
})
