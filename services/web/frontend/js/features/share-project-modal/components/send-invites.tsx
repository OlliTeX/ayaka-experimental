import AddCollaborators from './add-collaborators'
import AddCollaboratorsUpgrade from './add-collaborators-upgrade'
import CollaboratorsLimitUpgrade from './collaborators-limit-upgrade'
import AccessLevelsChanged from './access-levels-changed'
import OLRow from '@/shared/components/ol/ol-row'
import { useShareProjectContext } from '@/features/share-project-modal/components/share-project-modal'
import useCollaboratorSlots from '@/features/share-project-modal/hooks/use-collaborator-slots'

export default function SendInvites() {
  const {
    canAddCollaborators,
    hasExceededCollaboratorLimit,
    haveAnyEditorsBeenDowngraded,
    somePendingEditorsResolved,
  } = useCollaboratorSlots()
  const { sharingLinkData } = useShareProjectContext()
  // True when link-sharing editors are being limited to view-only because the
  // project is over its collaborator limit (some or all of them).
  const linkSharingDowngraded = Boolean(sharingLinkData?.downgraded)

  return (
    <OLRow className="invite-controls pb-3">
      {hasExceededCollaboratorLimit && !haveAnyEditorsBeenDowngraded && (
        <AddCollaboratorsUpgrade />
      )}

      {haveAnyEditorsBeenDowngraded && (
        <AccessLevelsChanged
          somePendingEditorsResolved={somePendingEditorsResolved}
        />
      )}

      {!hasExceededCollaboratorLimit &&
        !haveAnyEditorsBeenDowngraded &&
        (!canAddCollaborators || linkSharingDowngraded) && (
          <CollaboratorsLimitUpgrade />
        )}
      <AddCollaborators readOnly={!canAddCollaborators} />
    </OLRow>
  )
}
