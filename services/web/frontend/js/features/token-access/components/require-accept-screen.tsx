import { FC } from 'react'
import getMeta from '@/utils/meta'
import Invite from '@/features/share-project/invite'

export type RequireAcceptData = {
  projectName?: string
}

export const RequireAcceptScreen: FC<{
  requireAcceptData: RequireAcceptData
  sendPostRequest: (confirmedByUser: boolean) => void
}> = ({ requireAcceptData, sendPostRequest }) => {
  const user = getMeta('ol-user')

  return (
    <Invite
      projectName={requireAcceptData.projectName || 'This project'}
      email={user?.email || ''}
      submitHandler={() => sendPostRequest(true)}
    />
  )
}
