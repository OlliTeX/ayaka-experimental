import type { Message } from '@/features/chat/context/chat-context'
import { User } from '../../../../../types/user'
import MessageContent from '@/features/chat/components/message-content'
import classNames from 'classnames'
import MaterialIcon from '@/shared/components/material-icon'
import MessageDropdown from '@/features/chat/components/message-dropdown'
import { useFeatureFlag } from '@/shared/context/split-test-context'
import { UserAvatarCircle } from '@/shared/components/user-avatars'
import { getChatUserName } from '@/features/chat/utils/chat-user-name'

function MessageAvatar({ user }: { user?: User }) {
  const name = getChatUserName(user)

  if (!name) {
    return (
      <UserAvatarCircle className="message-avatar">
        <MaterialIcon
          type="delete"
          className="message-avatar-deleted-user-icon"
        />
      </UserAvatarCircle>
    )
  }

  return (
    <UserAvatarCircle
      className="message-avatar"
      userId={user?.id}
      name={name}
    />
  )
}

export function MessageAndDropdown({
  message,
  fromSelf,
  isLast,
  isFirst,
}: {
  message: Message
  fromSelf: boolean
  isLast: boolean
  isFirst: boolean
}) {
  const hasChatEditDelete = useFeatureFlag('chat-edit-delete')

  return (
    <div className="message-row">
      {!fromSelf && isLast ? (
        <MessageAvatar user={message.user} />
      ) : (
        <div className="message-avatar-placeholder" />
      )}
      <div
        className={classNames('message-container', {
          'message-from-self': fromSelf,
          'first-row-in-message': isFirst,
          'last-row-in-message': isLast,
          'pending-message': message.pending,
        })}
      >
        <div>
          {hasChatEditDelete && fromSelf ? (
            <MessageDropdown message={message} />
          ) : null}
        </div>
        <div className="message-content">
          <MessageContent
            content={message.content}
            messageId={message.id}
            edited={message.edited}
          />
        </div>
      </div>
    </div>
  )
}
