// Screen readers skip a lone hyphen as punctuation and read the Mac modifier
// glyphs by their Unicode names (⇧ is "upwards white arrow"), so the hidden
// description spells them out while the tooltip keeps the glyphs
const SPOKEN_KEYS: Record<string, string> = {
  '⌘': 'Command',
  '⇧': 'Shift',
  '⌥': 'Option',
  '⌃': 'Control',
  '-': 'minus',
  '[': 'left bracket',
  ']': 'right bracket',
}

export function spokenShortcut(shortcut: string) {
  return Array.from(shortcut, char =>
    char in SPOKEN_KEYS ? ` ${SPOKEN_KEYS[char]} ` : char
  )
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}

export function OLTooltipLabelWithShortcut({
  label,
  shortcut,
  belowLabel,
}: {
  label: string
  shortcut: string
  belowLabel?: boolean
}) {
  if (belowLabel) {
    return (
      <>
        <div>{label}</div>
        <div>{shortcut}</div>
      </>
    )
  }
  return <>{`${label} (${shortcut})`}</>
}
