import MaterialIcon from '@/shared/components/material-icon'
import { useShareProjectContext } from './share-project-modal'

export default function FooterSuccessMessage() {
  const { successActionMessage } = useShareProjectContext()

  if (!successActionMessage) {
    return null
  }

  return (
    <div className="ms-auto px-3 align-self-center">
      <div
        className="d-flex gap-2 align-items-center"
        role="status"
        aria-live="polite"
      >
        <MaterialIcon unfilled type="check_circle" className="text-success" />
        <span>{successActionMessage}</span>
      </div>
    </div>
  )
}
