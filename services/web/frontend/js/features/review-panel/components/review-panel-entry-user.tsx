import { memo } from 'react'
import { buildName } from '@/shared/utils/build-name'
import { ReviewPanelUser } from '../../../../../types/review-panel/review-panel'
import { ChangesUser } from '@/shared/context/changes-users-context'
import { UserAvatarCircle } from '@/shared/components/user-avatars'
import { useTranslation } from 'react-i18next'
import { formatTimeBasedOnYear } from '@/shared/utils/format-date'

// The author of an entry: their avatar beside their name, with the time of
// the entry, if there is one, under the name
const ReviewPanelEntryUser = ({
  user,
  date
}: {
  user?: ReviewPanelUser | ChangesUser
  date?: string | number | Date
}) => {
  const { t } = useTranslation()
  const userName = user ? buildName(user) : t('deleted_user')

  return (
    <div className="review-panel-entry-author">
      <UserAvatarCircle
        userId={user?.id}
        name={userName}
        size={24}
        expression="theme"
      />
      <div className="review-panel-entry-author-text">
        <div className="review-panel-entry-user" translate="no">
          {userName}
        </div>
        {date && (
          <div className="review-panel-entry-time">
            {formatTimeBasedOnYear(date, { short: true })}
          </div>
        )}
      </div>
    </div>
  )
}

export default memo(ReviewPanelEntryUser)
