import { expect } from 'chai'
import { render, screen } from '@testing-library/react'
import path from 'node:path'
import { PermissionsContext } from '@/features/ide-react/context/permissions-context'

const actionsPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/review-panel/hooks/use-tracked-changes-actions.ts'
  )
)

describe('editor floating menu accessibility', function () {
  let originalActions: any
  let TrackedChangesActions: any
  let AddCommentAction: any

  beforeEach(async function () {
    originalActions = require.cache[actionsPath]
    require.cache[actionsPath] = {
      id: actionsPath,
      filename: actionsPath,
      loaded: true,
      exports: {
        __esModule: true,
        useTrackedChangesActions: () => ({
          changesInSelection: [{}],
          acceptChangesHandler: () => {},
          rejectChangesHandler: () => {},
        }),
      },
    } as any
    ;({ default: TrackedChangesActions } = await import(
      '@/features/editor-floating-menu/components/tracked-changes-actions'
    ))
    ;({ default: AddCommentAction } = await import(
      '@/features/editor-floating-menu/components/add-comment-action'
    ))
  })

  afterEach(function () {
    if (originalActions) require.cache[actionsPath] = originalActions
    else delete require.cache[actionsPath]
  })

  it('uses label tooltips without duplicate hidden descriptions', function () {
    render(
      <PermissionsContext.Provider value={{ write: true, comment: true } as any}>
        <TrackedChangesActions />
        <AddCommentAction />
      </PermissionsContext.Provider>
    )

    const buttons = screen.getAllByRole('button')
    expect(buttons).to.have.length(3)
    for (const button of buttons) {
      expect(button.getAttribute('aria-label')).to.exist
      expect(button.getAttribute('aria-describedby')).to.equal(null)
      expect(button.querySelector('.visually-hidden')).to.equal(null)
    }
  })
})
