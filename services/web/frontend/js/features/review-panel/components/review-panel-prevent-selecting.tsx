const stopPropagation = (e: React.FocusEvent | React.MouseEvent) => {
  e.stopPropagation()
  e.preventDefault()
}

export const PreventSelectingEntry = ({
  children,
}: {
  children: React.ReactNode
}) => {
  return (
     
    <div
      onMouseDown={stopPropagation}
      onFocus={stopPropagation}
      onMouseUp={stopPropagation}
    >
      {children}
    </div>
  )
}
