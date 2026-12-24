import { useMemo } from 'react'
import { useMultipleSelection } from 'downshift'
import SelectCollaborators, { ContactItem } from './select-collaborators'
import { useUserContacts } from '../hooks/use-user-contacts'
import { useProjectContext } from '@/shared/context/project-context'
import OLForm from '@/shared/components/ol/ol-form'
import { getNamedMemberEmails } from '@/features/share-project-modal/utils/members'

export default function AddCollaborators({ readOnly }: { readOnly?: boolean }) {
  const { data: contacts } = useUserContacts()

  const { project } = useProjectContext()
  const { members } = project || {}

  const currentMemberEmails = useMemo(
    () => getNamedMemberEmails(members),
    [members]
  )

  const nonMemberContacts = useMemo(() => {
    if (!contacts) {
      return null
    }

    return contacts.filter(
      contact => !currentMemberEmails.includes(contact.email.toLowerCase())
    )
  }, [contacts, currentMemberEmails])

  const multipleSelectionProps = useMultipleSelection<ContactItem>({
    initialActiveIndex: 0,
    initialSelectedItems: [],
  })

  return (
    <OLForm className="add-collabs">
      <SelectCollaborators
        options={nonMemberContacts || []}
        multipleSelectionProps={multipleSelectionProps}
        currentMemberEmails={currentMemberEmails}
        readOnly={readOnly}
        size="lg"
      />
    </OLForm>
  )
}
