// Created on first use and reused: building a segmenter is far costlier than
// segmenting one character, and avatars call this on every render
let graphemeSegmenter: Intl.Segmenter | undefined

// The first character a reader sees, so leading whitespace is skipped
export default function firstCharacter(str: string): string {
  const text = str.trimStart()
  if (!text) {
    return ''
  }

  if (Intl?.Segmenter) {
    try {
      graphemeSegmenter ??= new Intl.Segmenter(undefined, {
        granularity: 'grapheme',
      })
      // eslint-disable-next-line no-unreachable-loop
      for (const { segment } of graphemeSegmenter.segment(text)) {
        return segment
      }
    } catch {
      // Fall back to the code point approach below.
    }
  }

  // NOTE: .charAt(0), [0], and .substring(0, 1) will all split multi-byte
  // characters (e.g. emojis) into multiple characters, but the spread operator
  // will keep them mostly intact. This still isn't perfect, so the grapheme
  // segmenter above is preferred when available.
  const [first] = [...text]
  return first ?? ''
}
