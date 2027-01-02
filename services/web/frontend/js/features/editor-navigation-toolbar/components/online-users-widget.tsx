import { OnlineUser } from '@/features/ide-react/context/online-users-context'
import { UserAvatars } from '@/shared/components/user-avatars'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Doc } from '@ol-types/doc'

export const OnlineUsersWidget = ({
  onlineUsers,
  goToUser,
}: {
  onlineUsers: OnlineUser[]
  goToUser: (user: OnlineUser) => Promise<Doc | undefined>
}) => {
  const { t } = useTranslation()

  const users = useMemo(
    () =>
      onlineUsers.map(user => ({
        userId: user.user_id,
        name: user.name,
        onClick: () => {
          goToUser(user)
        },
      })),
    [onlineUsers, goToUser]
  )

  return (
    <UserAvatars
      users={users}
      idPrefix="online-user"
      overflowHeading={t('connected_users')}
      overflowDescription={count => t('n_more_collaborators', { count })}
      overflowRemainderDescription={count =>
        t('plus_n_collaborators', { count })
      }
      size={28}
    />
  )
}
