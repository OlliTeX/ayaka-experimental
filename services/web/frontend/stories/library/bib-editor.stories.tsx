import { Meta } from '@storybook/react-webpack5'
import BibEntryForm from '@modules/bib-editor/frontend/js/components/bib-entry-form'
import BibEntryList from '@modules/bib-editor/frontend/js/components/bib-entry-list'
import { BibEditorProvider } from '@modules/bib-editor/frontend/js/context/bib-editor-context'

/**
 * Coverage for the bib-editor library UI, added 2026-12-20 — the module
 * post-dates the last storybook update (2026-06-26).
 */
const meta: Meta = {
  title: 'Library / Bib Editor',
  decorators: [
    Story => (
      <BibEditorProvider>
        <Story />
      </BibEditorProvider>
    ),
  ],
}

const formArgs = {
  entry: { type: 'article', fields: {} } as any,
  kind: 'new' as const,
  originalId: null,
  onFormChange: () => {},
}

export const EntryForm = () => <BibEntryForm {...formArgs} />

export const EntryList = () => (
  <BibEntryList entries={[]} onSelect={() => {}} />
)

export default meta