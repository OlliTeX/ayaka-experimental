import { login } from '../../../helpers/login'
import { openNewProject } from '../../../helpers/project'
import { ADMIN_EMAIL, ensureAdminExists } from '../../../helpers/users'

// File → Word count. The whole-document count is always shown; the
// Selection section (data-testid="word-count-selection") appears only when
// the editor has a selection when the action is taken.
describe('word count', function () {
  before(function () {
    ensureAdminExists()
  })

  beforeEach(function () {
    login(ADMIN_EMAIL)
  })

  function openWordCount() {
    cy.findByRole('button', { name: 'File' }).click()
    cy.findByRole('menuitem', { name: 'Word count' }).click()
  }

  it('shows the whole-document count without a selection', function () {
    openNewProject()

    openWordCount()
    cy.findByRole('dialog').within(() => {
      cy.findByText('Words').should('exist')
      cy.findByText('Selection', { exact: true }).should('not.exist')
    })
  })

  it('shows the Selection section when text is selected', function () {
    openNewProject()

    cy.log('Select the whole document (focus the editor, then Ctrl+A)')
    cy.window().then(win => {
      ;(win.document.querySelector('.cm-content') as HTMLElement).focus()
    })
    cy.get('.cm-content').type('{ctrl+a}')
    cy.window().then(win => {
      expect(
        win.document.getSelection()?.toString().length,
        'the editor selection'
      ).to.be.greaterThan(0)
    })

    openWordCount()
    cy.findByRole('dialog').within(() => {
      cy.findByTestId('word-count-selection').should('exist')
      cy.findByTestId('word-count-selection-words')
        .invoke('text')
        .then(text => {
          expect(parseInt(text.replace(/\D/g, ''), 10)).to.be.greaterThan(0)
        })
      // The blank project has \title and \section{Introduction}; the
      // counter reports at least one heading
      cy.findByTestId('word-count-selection-headers')
        .invoke('text')
        .then(text => {
          expect(parseInt(text.replace(/\D/g, ''), 10)).to.be.greaterThan(0)
        })
    })
  })
})
