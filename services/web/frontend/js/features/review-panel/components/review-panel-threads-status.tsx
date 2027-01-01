import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import Notification from '@/shared/components/notification'
import { useGlobalAlertsContainerIfAny } from '@/features/ide-react/context/global-alerts-context'
import { useThreadsStatus } from '../context/threads-context'

type Warning = 'loadFailed' | 'keepFailed' | 'sendFailed'

function ReviewPanelThreadsStatus() {
  const { t } = useTranslation()
  const status = useThreadsStatus()
  const globalAlertsContainer = useGlobalAlertsContainerIfAny()
  // A warning put away stays away until its condition clears.
  const [dismissed, setDismissed] = useState<Record<Warning, boolean>>({
    loadFailed: false,
    keepFailed: false,
    sendFailed: false,
  })
  useEffect(() => {
    setDismissed(value =>
      (value.loadFailed && !status.loadFailed) ||
      (value.keepFailed && !status.keepFailed) ||
      (value.sendFailed && !status.sendFailed)
        ? {
            loadFailed: value.loadFailed && status.loadFailed,
            keepFailed: value.keepFailed && status.keepFailed,
            sendFailed: value.sendFailed && status.sendFailed,
          }
        : value
    )
  }, [status])

  const shown = (warning: Warning) => status[warning] && !dismissed[warning]
  const dismiss = (warning: Warning) => () =>
    setDismissed(value => ({ ...value, [warning]: true }))

  const { dropped, dismissDropped } = status

  if (
    !globalAlertsContainer ||
    (!shown('loadFailed') &&
      !shown('keepFailed') &&
      !shown('sendFailed') &&
      !dropped.length)
  ) {
    return null
  }

  return createPortal(
    <div className="notification-list">
      {shown('loadFailed') && (
        <Notification
          type="warning"
          content={t('comments_could_not_be_loaded')}
          isDismissible
          onDismiss={dismiss('loadFailed')}
        />
      )}
      {shown('keepFailed') && (
        <Notification
          type="warning"
          content={t('comments_could_not_be_saved_on_this_device')}
          isDismissible
          onDismiss={dismiss('keepFailed')}
        />
      )}
      {shown('sendFailed') && (
        <Notification
          type="warning"
          content={t('comments_could_not_be_sent_yet')}
          ariaLive="polite"
          isDismissible
          onDismiss={dismiss('sendFailed')}
        />
      )}
      {dropped.length > 0 && (
        <Notification
          type="warning"
          content={
            <>
              <p>{t('comments_could_not_be_sent_deleted')}</p>
              <ul>
                {dropped.map(message => (
                  <li key={message.id} translate="no">
                    {message.content}
                  </li>
                ))}
              </ul>
            </>
          }
          ariaLive="polite"
          isDismissible
          onDismiss={() => dismissDropped(dropped)}
        />
      )}
    </div>,
    globalAlertsContainer
  )
}

export default ReviewPanelThreadsStatus
