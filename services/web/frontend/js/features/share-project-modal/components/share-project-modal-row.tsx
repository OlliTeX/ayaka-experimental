import { forwardRef } from 'react'

const ShareProjectModalRow = forwardRef<
  HTMLDivElement,
  React.PropsWithChildren
>(({ children }, ref) => {
  return (
    <div ref={ref} className="d-flex justify-content-between flex-wrap py-2">
      {children}
    </div>
  )
})

ShareProjectModalRow.displayName = 'ShareProjectModalRow'

export default ShareProjectModalRow
