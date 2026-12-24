export function hasBalancedBraces(value: string): boolean {
  let openBraces = 0
  for (const c of value) {
    if (c === '{') {
      openBraces += 1
    } else if (c === '}') {
      if (openBraces === 0) {
        return false
      }
      openBraces -= 1
    }
  }
  return openBraces === 0
}
