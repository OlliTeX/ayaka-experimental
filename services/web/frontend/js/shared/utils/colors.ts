import { generateMD5Hash } from './md5'

// Hues once left room for a range reserved for the current user. User colours
// no longer use hues, but changing this would change every existing tag's
// default colour.
const HUE_COUNT = 320

const cachedHues = new Map()

export function getHueForId(id: string) {
  if (cachedHues.has(id)) {
    return cachedHues.get(id)
  }

  const hash = generateMD5Hash(id)

  const hue = parseInt(hash.slice(0, 8), 16) % HUE_COUNT

  cachedHues.set(id, hue)

  return hue
}
