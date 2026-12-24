import userColors from './user-colors.json' with { type: 'json' }

export const USER_COLOR_COUNT = userColors.colors.length

export function isAnonymousUserId(
  userId?: string | null
): userId is null | undefined | 'anonymous-user' {
  return userId == null || userId === 'anonymous-user'
}

// The same user always gets the same colour
export function getUserColorIndex(userId: string): number {
  let sum = 0
  for (let i = 0; i < userId.length; i++) {
    sum += userId.charCodeAt(i)
  }
  return sum % USER_COLOR_COUNT
}
