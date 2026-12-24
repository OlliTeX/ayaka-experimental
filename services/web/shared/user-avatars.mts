// Keep in sync with $max-user-circles-displayed in user-avatars.scss
const MAX_USER_CIRCLES_DISPLAYED = 5

// Keeps the "+N" circle from growing over "+99"
const MAX_OVERFLOW_COUNT_DISPLAYED = 99

// The users a row of avatars shows a circle for, and how many more go into the
// "+N" circle that takes the last place. totalCount can exceed users.length,
// e.g. when some users have no name to show.
export function splitUserAvatarRow<T>(
  users: T[],
  totalCount: number = users.length
): { shown: T[]; overflowCount: number } {
  if (totalCount <= MAX_USER_CIRCLES_DISPLAYED) {
    return { shown: users, overflowCount: 0 }
  }
  const shown = users.slice(0, MAX_USER_CIRCLES_DISPLAYED - 1)
  return { shown, overflowCount: totalCount - shown.length }
}

export function formatOverflowCount(count: number): string {
  return `+${Math.min(count, MAX_OVERFLOW_COUNT_DISPLAYED)}`
}
