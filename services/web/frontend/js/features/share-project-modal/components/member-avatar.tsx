import { UserAvatarCircle } from '@/shared/components/user-avatars'
import MaterialIcon from '@/shared/components/material-icon'
import { buildName } from '@/shared/utils/build-name'

type MemberAvatarUser = {
  _id: string
  first_name?: string
  last_name?: string
  email?: string
}

// A row's avatar in the invited people list. Without a user (a pending
// invite) it is a neutral circle with a mail icon.
export default function MemberAvatar({ user }: { user?: MemberAvatarUser }) {
  if (!user) {
    return (
      <UserAvatarCircle size={28}>
        <MaterialIcon type="mail" unfilled />
      </UserAvatarCircle>
    )
  }

  return (
    <UserAvatarCircle
      userId={user._id}
      name={buildName(user)}
      size={28}
      expression="pastel"
    />
  )
}
