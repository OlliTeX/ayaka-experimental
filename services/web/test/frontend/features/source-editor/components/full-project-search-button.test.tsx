import { render, screen } from '@testing-library/react'
import { expect } from 'chai'
import sinon from 'sinon'
import { FullProjectSearchButton } from '@/features/source-editor/components/full-project-search-button'
import { CodeMirrorViewContext } from '@/features/source-editor/components/codemirror-context'
import {
  EditorProviders,
  PROJECT_ID,
} from '../../../helpers/editor-providers'
import { docId, mockDoc } from '../helpers/mock-doc'

describe('FullProjectSearchButton', function () {
  let originalAbortSignal: typeof AbortSignal

  beforeEach(function () {
    originalAbortSignal = globalThis.AbortSignal
    globalThis.AbortSignal = window.AbortSignal
  })

  afterEach(function () {
    globalThis.AbortSignal = originalAbortSignal
  })

  it('puts the accessible name on the button rather than its icon', function () {
    window.metaAttributesCache.set('ol-ExposedSettings', {
      ...window.metaAttributesCache.get('ol-ExposedSettings'),
      validRootDocExtensions: ['tex'],
    })

    render(
      <EditorProviders
        projectId={PROJECT_ID}
        scope={
          {
            editor: {
              sharejs_doc: mockDoc(''),
              openDocName: 'test.tex',
              currentDocumentId: docId,
              wantTrackChanges: false,
            },
            pdf: { logEntryAnnotations: {} },
            permissions: { comment: true, trackedWrite: true, write: true },
            toggleReviewPanel: sinon.stub(),
            toggleTrackChangesForEveryone: sinon.stub(),
            refreshResolvedCommentsDropdown: sinon.stub(),
            onlineUserCursorHighlights: {},
            permissionsLevel: 'owner',
          } as any
        }
      >
        <CodeMirrorViewContext.Provider value={{} as any}>
          <FullProjectSearchButton query={{} as any} />
        </CodeMirrorViewContext.Provider>
      </EditorProviders>
    )

    const button = screen.getByRole('button', {
      name: 'Search all project files',
    })
    expect(button.getAttribute('aria-label')).to.equal(
      'Search all project files'
    )
    expect(button.querySelector('.visually-hidden')).to.equal(null)
  })
})
