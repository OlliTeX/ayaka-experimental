import OLButton from '@/shared/components/ol/ol-button'
import Setting from './setting'
import { ButtonVariants } from '@/shared/components/types/button-props'

export default function ButtonSetting({
  id,
  label,
  buttonText,
  onClick,
  description,
  disabled,
  variant = 'secondary',
}: {
  id: string
  label: string
  buttonText: string
  onClick: () => void
  description?: string
  disabled?: boolean
  variant?: ButtonVariants
}) {
  return (
    <Setting controlId={id} label={label} description={description}>
      <OLButton
        id={id}
        variant={variant}
        size="sm"
        onClick={onClick}
        disabled={disabled}
      >
        {buttonText}
      </OLButton>
    </Setting>
  )
}
