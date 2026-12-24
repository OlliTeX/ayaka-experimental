import getMeta from '@/utils/meta'
import { getUserColorIndex, isAnonymousUserId } from '@shared/user-colors.mts'

function isCurrentUserId(userId: string): boolean {
  return getMeta('ol-user_id') === userId
}

// Each colour has a pastel and a saturated expression. 'theme' shows saturated
// on the light theme and pastel on the dark one; 'editor-theme' does the same
// by the editor's theme, which can differ from the page's (see
// userColorsTheme).
export type UserColorExpression =
  | 'pastel'
  | 'saturated'
  | 'theme'
  | 'editor-theme'

// Class names that give an element a user's colour (see user-colors.scss).
// By default you get the saturated expression and everyone else the pastel
// one; an expression applies to everyone.
//
// Which expression a place uses:
// - lists of collaborators, e.g. the toolbar: the default, saturated for you
// - rosters, e.g. the workspace members: 'pastel' for everyone
// - avatars on themed panels, e.g. the review panel: 'theme'
// - colours inside the editor, e.g. collaborator cursors: 'editor-theme'
// - lists with their own colours, e.g. mentions: set by their stylesheet
export function getUserColorClassName(
  userId?: string,
  { expression }: { expression?: UserColorExpression } = {}
): string {
  const anonymous = isAnonymousUserId(userId)
  const colorClassName = anonymous
    ? 'user-color-neutral'
    : `user-color-${getUserColorIndex(userId)}`

  if (expression === 'theme') {
    return `${colorClassName} user-color-follows-theme`
  }

  if (expression === 'editor-theme') {
    return `${colorClassName} user-color-follows-editor-theme`
  }

  const saturated = expression
    ? expression === 'saturated'
    : !anonymous && isCurrentUserId(userId)

  if (saturated) {
    return `${colorClassName} user-color-saturated`
  }

  return colorClassName
}
