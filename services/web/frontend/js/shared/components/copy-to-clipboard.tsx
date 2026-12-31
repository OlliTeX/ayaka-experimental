import { memo, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import OLButton from '@/shared/components/ol/ol-button'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import OLIconButton from '@/shared/components/ol/ol-icon-button'
import MaterialIcon from '@/shared/components/material-icon'

export const CopyToClipboard = memo<{
  content: string
  tooltipId: string
  kind?: 'text' | 'icon' | 'button'
  unfilled?: boolean
  accessibilityLabel?: string
  onClick?: () => void
}>(
  ({
    content,
    tooltipId,
    kind = 'icon',
    unfilled = false,
    accessibilityLabel,
    onClick,
  }) => {
    const { t } = useTranslation()

    const [copied, setCopied] = useState(false)

    const handleClick = useCallback(() => {
      navigator.clipboard.writeText(content).then(() => {
        setCopied(true)
        window.setTimeout(() => {
          setCopied(false)
        }, 1500)
      })
      if (onClick) {
        onClick()
      }
    }, [content, onClick])

    if (!navigator.clipboard?.writeText) {
      return null
    }

    const buttonText = copied ? t('copied') : t('copy')
    const copiedText = `${t('copied')}!`
    const overlayProps = { delay: copied ? 1000 : 250 }

    return (
      <>
        {kind === 'icon' ? (
          <OLIconButton
            onClick={handleClick}
            variant="link"
            size="sm"
            accessibilityLabel={accessibilityLabel ?? t('copy')}
            className="copy-button"
            icon={copied ? 'check' : 'content_copy'}
            unfilled={unfilled}
            tooltip={{
              description: copied ? copiedText : undefined,
              overlayProps,
            }}
          />
        ) : (
          <OLTooltip
            id={tooltipId}
            type={copied ? 'description' : 'label'}
            description={copied ? copiedText : t('copy')}
            overlayProps={overlayProps}
          >
            {kind === 'text' ? (
              <OLButton
                onClick={handleClick}
                size="sm"
                variant="secondary"
                className="copy-button"
              >
                {buttonText}
              </OLButton>
            ) : (
              <OLButton
                onClick={handleClick}
                size="sm"
                variant="ghost"
                className="copy-button copy-button-ghost"
              >
                {copied ? (
                  <MaterialIcon type="check" />
                ) : (
                  <MaterialIcon type="content_copy" unfilled />
                )}
                {buttonText}
              </OLButton>
            )}
          </OLTooltip>
        )}
        <span role="status" className="visually-hidden">
          {copied && t('copied')}
        </span>
      </>
    )
  }
)
CopyToClipboard.displayName = 'CopyToClipboard'
