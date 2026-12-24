import userColors from './user-colors.json' with { type: 'json' }
import userColorPrimitives from './user-color-primitives.json' with { type: 'json' }
import foundationColors from '../frontend/stylesheets/foundations/tokens/colors.json' with { type: 'json' }
import { getUserColorIndex, isAnonymousUserId } from './user-colors.mts'

type UserColorToken = { value: string; foundation: boolean }

const PALETTE_PRIMITIVES: Record<string, string> = userColorPrimitives
const FOUNDATION_PRIMITIVES: Record<string, { $value: string }> =
  foundationColors.PrimitiveColor

// Bad palette data, such as a misspelt or ambiguous name, shouldn't break what
// shows a colour: it is logged once per name and getUserColorValues serves
// FALLBACK_USER_COLOR. The palette test fails on it.
const FALLBACK_USER_COLOR = { background: '#e7e9ee', text: '#495365' } // neutral-20 and neutral-70
const reportedTokens = new Set<string>()

function reportBadToken(token: string, problem: string) {
  if (!reportedTokens.has(token)) {
    reportedTokens.add(token)
    console.warn(`User colour token ${token} ${problem}`)
  }
}

export function resolveUserColorToken(token: string): UserColorToken | null {
  if (token.startsWith('#')) {
    return { value: token, foundation: false }
  }

  const inPalette = Object.hasOwn(PALETTE_PRIMITIVES, token)
  const inFoundations = Object.hasOwn(FOUNDATION_PRIMITIVES, token)

  if (inPalette && inFoundations) {
    reportBadToken(
      token,
      'is defined both in user-color-primitives.json and in the Foundation colours'
    )
    return null
  }
  if (inPalette) {
    return { value: PALETTE_PRIMITIVES[token], foundation: false }
  }
  if (inFoundations) {
    return { value: FOUNDATION_PRIMITIVES[token].$value, foundation: true }
  }
  reportBadToken(token, 'is unknown')
  return null
}

type UserColorSurface = 'light' | 'dark'
type UserColorShade = 'pastel' | 'saturated'

// A user's colour as hex values, for places without the stylesheet, such as
// emails. A missing userId (a deleted or anonymous user) is neutral.
export function getUserColorValues(
  userId: string | null | undefined,
  surface: UserColorSurface,
  shade: UserColorShade
): { background: string; text: string } {
  const [background, text] = isAnonymousUserId(userId)
    ? [userColors.neutral.background, userColors.neutral.text]
    : [
        userColors.colors[getUserColorIndex(userId)][surface][shade],
        userColors.text[shade],
      ]
  const resolvedBackground = resolveUserColorToken(background)
  const resolvedText = resolveUserColorToken(text)
  if (!resolvedBackground || !resolvedText) {
    return FALLBACK_USER_COLOR
  }
  return { background: resolvedBackground.value, text: resolvedText.value }
}
