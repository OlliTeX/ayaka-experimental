import Notification from '@/shared/components/notification'
import { Trans } from 'react-i18next'
import { useDetachCompileContext as useCompileContext } from '@/shared/context/detach-compile-context'
import { useSplitTest } from '@/shared/context/split-test-context'

const CheckpointCompilesEnabledReminder = () => {
  // compiles are checkpointed exactly where the visible region can be compiled
  const { canCompileVisibleRegion } = useCompileContext()

  // the experiment's survey, which the labs page links to as well
  const surveyLink = useSplitTest('compile-visible-region').info?.badgeInfo?.url

  if (!canCompileVisibleRegion) {
    return null
  }

  const content = (
    <Trans
      i18nKey="recompiles_just_got_faster"
      components={[
        <strong />, // eslint-disable-line react/jsx-key
        <strong />, // eslint-disable-line react/jsx-key
        surveyLink ? (
          // eslint-disable-next-line jsx-a11y/anchor-has-content
          <a href={surveyLink} target="_blank" rel="noopener noreferrer" />
        ) : (
          <span />
        ),
      ]}
    />
  )

  return (
    <div className="notification-list">
      <Notification content={content} type="info" className="mb-0" />
    </div>
  )
}

export default CheckpointCompilesEnabledReminder
