import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'

// TODO(history-ot reviewers): remove once reviewing works where the file tree
// is in history. Until then the server treats a reviewer there as a viewer and
// refuses requests for the role, so it is offered only to show the role that a
// member, link or request already has.
export function canOfferReviewerRole(current?: string | false): boolean {
  return current === 'review' || !fileTreeIsInHistory()
}
