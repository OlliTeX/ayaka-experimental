import { prepareWaitForNextCompileSlot } from '../../../helpers/compile'
import { login } from '../../../helpers/login'
import {
  createProject,
  createTypstProject,
  pdfPreview,
  projectName,
} from '../../../helpers/project'
import { ADMIN_EMAIL, ensureAdminExists } from '../../../helpers/users'

// Typst projects compile through services/clsi-typst (in-container tinymist,
// no sibling container needed) and share the compile API with TeX projects.
// Every test opens its own fresh project.
describe('typst', function () {
  before(function () {
    ensureAdminExists()
  })

  beforeEach(function () {
    login(ADMIN_EMAIL)
  })

  // Creates a project, opens it, waits for the auto-compile to finish and
  // the editor + PDF to have the given text.
  function openTypstProject(
    name: string,
    template: 'basic' | 'article' | 'example' = 'basic'
  ) {
    const compiler = prepareWaitForNextCompileSlot()
    createTypstProject(name, template).then(projectId => {
      compiler.waitForCompile(() => {
        cy.visit(`/project/${projectId}`)
        cy.get('.cm-content').should('contain.text', name)
      })
    })
    pdfPreview().should('contain.text', name)
  }

  it('creates a basic project from the New project menu and compiles it to a PDF', function () {
    const name = projectName('Typst')

    // The welcome screen (empty project list) has its own dropdown without
    // the module entries; with one project the navbar offers the full
    // New project menu.
    createProject(projectName('Seed'))

    cy.visit('/project')
    cy.findAllByRole('button', { name: 'New project' }).first().click()
    cy.findByRole('menuitem', { name: 'Typst project' }).click()
    cy.findByRole('dialog').within(() => {
      cy.get('#typst-project-name').clear().type(name)
      cy.findByRole('radio', { name: 'Typst project' }).should(
        'be.checked'
      )
    })
    cy.findByRole('button', { name: 'Create' }).click()

    // The editor loads with main.typ titled after the project, and the
    // auto-compile produces a PDF with the same title.
    cy.get('.cm-content').should('contain.text', name)
    pdfPreview().should('contain.text', name)
  })

  it('creates a basic project over HTTP and compiles it to a PDF', function () {
    openTypstProject(projectName('Http'))
  })

  it('creates an example project with the figure and bibliography and compiles it', function () {
    const name = projectName('Example')
    createTypstProject(name, 'example').then(projectId => {
      const compiler = prepareWaitForNextCompileSlot()
      compiler.waitForCompile(() => {
        cy.visit(`/project/${projectId}`)
        cy.get('.cm-content').should('contain.text', 'Your Paper')

        cy.log('File tree has the figure and the bibliography')
        cy.findByRole('treeitem', { name: 'frog.jpg' }).should('exist')
        cy.findByRole('treeitem', { name: 'sample.bib' }).should('exist')
      })
    })
    pdfPreview().should('contain.text', 'Your Paper')
  })

  it('offers SyncTeX from the PDF to the code', function () {
    const name = projectName('SyncTeX')
    openTypstProject(name)

    cy.log('double click on the title in the PDF')
    pdfPreview().findByText(name).dblclick()
    cy.get('.cm-activeLine').should('contain.text', name)
  })

  it('shows a Typst compile error and recompiles after it is fixed', function () {
    const name = projectName('Error')
    const compiler = prepareWaitForNextCompileSlot()
    createTypstProject(name).then(projectId => {
      compiler.waitForCompile(() => {
        cy.visit(`/project/${projectId}`)
        cy.get('.cm-content').should('contain.text', name)
      })
    })
    const { recompile } = prepareWaitForNextCompileSlot()

    cy.log('Break the document with an unclosed box at the end')
    cy.get('.cm-content').focus()
    cy.get('.cm-content').type('{ctrl+End}\n#box(\nhello')

    // The edit triggers an auto-compile; let it finish so the
    // Recompile button is stable before we drive the next one.
    cy.wait(4_000)
    cy.findByRole('button', { name: 'Compiling…' }).should(
      'not.exist',
      { timeout: 30_000 }
    )
    cy.findByRole('button', { name: 'Recompile' }).should('be.visible')
    recompile()

    cy.log('The error surfaces in the logs; the pane usually auto-opens on error')
    cy.findAllByText(/error:/).should('exist', { timeout: 8_000 })

    cy.log('Remove the broken lines and recompile')
    cy.get('.cm-content').focus()
    cy.get('.cm-content').type('{backspace}'.repeat(12))
    cy.get('.cm-content').should('not.contain.text', 'hello')
    cy.wait(4_000)
    cy.findByRole('button', { name: 'Compiling…' }).should(
      'not.exist',
      { timeout: 30_000 }
    )
    cy.findByRole('button', { name: 'Recompile' }).should('be.visible')
    recompile()
    pdfPreview().should('contain.text', name)
  })
})
