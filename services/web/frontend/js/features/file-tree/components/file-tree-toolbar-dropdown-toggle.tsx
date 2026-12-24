import React, { forwardRef } from 'react'

const FileTreeToolbarDropdownToggle = forwardRef<
  HTMLButtonElement,
  React.ComponentProps<'button'>
>(function FileTreeToolbarDropdownToggle(
  { children, className, ...props },
  ref
) {
  return (
    <button
      ref={ref}
      className={`btn file-tree-toolbar-action-button ${className ?? ''}`}
      {...props}
    >
      {children}
    </button>
  )
})

export default FileTreeToolbarDropdownToggle
