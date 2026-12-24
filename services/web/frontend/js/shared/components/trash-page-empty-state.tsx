import MaterialIcon from '@/shared/components/material-icon'

export default function TrashPageEmptyState({
  heading,
  body,
}: {
  heading: string
  body: string
}) {
  return (
    <div className="trash-empty-state">
      <div className="trash-empty-state-icon">
        <MaterialIcon type="delete" unfilled />
      </div>
      <h2 className="trash-empty-state-heading">{heading}</h2>
      <p className="trash-empty-state-body">{body}</p>
    </div>
  )
}
