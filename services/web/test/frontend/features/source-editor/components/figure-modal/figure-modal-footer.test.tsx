import { expect } from 'chai'
import { render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import {
  FigureModalProvider,
  FigureModalSource,
  useFigureModalContext,
} from '@/features/source-editor/components/figure-modal/figure-modal-context'
import { FigureModalFooter } from '@/features/source-editor/components/figure-modal/figure-modal-footer'

function Setup() {
  const { dispatch } = useFigureModalContext()
  useEffect(() => {
    dispatch({
      getPath: async () => 'image.png',
      source: FigureModalSource.FILE_TREE,
    })
  }, [dispatch])
  return null
}

describe('FigureModalFooter', function () {
  it('disables the insert action while a path is being inserted', async function () {
    let getPath: (() => Promise<string>) | undefined
    const Capture = () => {
      getPath = useFigureModalContext().getPath
      return null
    }

    render(
      <FigureModalProvider>
        <Setup />
        <Capture />
        <FigureModalFooter
          inserting={true}
          onInsert={() => {}}
          onCancel={() => {}}
          onDelete={() => {}}
        />
      </FigureModalProvider>
    )

    await waitFor(() => expect(getPath).to.exist)
    const button = screen.getByRole('button', { name: /insert figure/i })
    expect((button as HTMLButtonElement).disabled).to.equal(true)
  })
})
