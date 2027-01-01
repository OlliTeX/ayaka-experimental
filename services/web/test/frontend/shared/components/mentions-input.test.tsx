import React from 'react'
import { render } from '@testing-library/react'
import { expect } from 'chai'
import { ProjectContext } from '@/shared/context/project-context'
import { MentionsInput } from '@/shared/components/mentions-input'

describe('<MentionsInput />', function () {
  it('enables native spellcheck on the CodeMirror content', function () {
    const { container } = render(
      <ProjectContext.Provider
        value={
          {
            project: {
              owner: {
                _id: 'owner-id',
                email: 'owner@example.com',
                first_name: 'Test',
                last_name: 'Owner',
              },
              members: [],
            },
          } as any
        }
      >
        <MentionsInput
          className="mentions-input-test"
          label="Comment"
          onSubmit={() => {}}
        />
      </ProjectContext.Provider>
    )

    const root = container.querySelector<HTMLElement>('.mentions-input-test')
    const content = root?.shadowRoot?.querySelector<HTMLElement>('.cm-content')

    expect(content).to.exist
    expect(content?.getAttribute('spellcheck')).to.equal('true')
    expect(content?.getAttribute('aria-label')).to.equal('Comment')
  })
})
