import { useTranslation } from 'react-i18next'
import { RailIndicator } from '@/features/ide-react/components/rail/rail-indicator'
import { useChatContext } from '@/features/chat/context/chat-context'

export const ChatIndicator = () => {
  const { t } = useTranslation()
  const { unreadMessageCount } = useChatContext()
  if (unreadMessageCount === 0) {
    return null
  }
  return (
    <RailIndicator
      count={unreadMessageCount}
      type="info"
      accessibilityLabel={t('unread_chat_messages_count', {
        count: unreadMessageCount,
      })}
    />
  )
}

export default ChatIndicator
