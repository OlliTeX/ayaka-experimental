import { User } from '../../../../../types/user'

// The name chat shows for a user, or undefined for a deleted user, whom chat
// receives without an id or an email
export function getChatUserName(user?: User) {
  return user?.id && user.email ? user.first_name || user.email : undefined
}
