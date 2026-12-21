import * as React from 'react'
import { Meta } from '@storybook/react-webpack5'
import { EditorState, type EditorState as EditorStateType } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { debugConsole } from '@/utils/debugging'
import {
  CodeMirrorStateContext,
  CodeMirrorViewContext,
} from '@/features/source-editor/components/codemirror-context'
import { EditorProvider } from '@/shared/context/editor-context'
import { ReactContextRoot } from '@/features/ide-react/context/react-context-root'
import CodemirrorToolbar from '@/features/source-editor/components/codemirror-toolbar'
import CodemirrorSearchForm from '@/features/source-editor/components/codemirror-search-form'

/**
 * Coverage for the source-editor (CodeMirror) components, added 2026-12-20 —
 * these post-date the last storybook update (2026-06-26).
 */
const meta: Meta = {
  title: 'Editor / Source Editor Components',
  decorators: [
    Story => {
      window.metaAttributesCache.set('ol-user', {
        email: 'storybook@example.com',
        name: 'Storybook',
      })
      return (
        <ReactContextRoot>
          <EditorProvider>
            <Story />
          </EditorProvider>
        </ReactContextRoot>
      )
    },
  ],
}

export const Toolbar = () => <CodemirrorToolbar />

export const SearchForm = () => <CodemirrorSearchForm />

export default meta
