import { ProjectMember } from '@/shared/context/types/project-metadata'
import { useTranslation } from 'react-i18next'

export default function MemberPrivileges({
  privileges,
  managingEditor = false,
}: {
  privileges: ProjectMember['privileges']
  managingEditor?: boolean
}) {
  const { t } = useTranslation()

  if (managingEditor && privileges === 'readAndWrite') {
    return t('managing_editor')
  }

  switch (privileges) {
    case 'readAndWrite':
      return t('editor')

    case 'readOnly':
      return t('viewer')

    case 'review':
      return t('reviewer')

    default:
      return null
  }
}
