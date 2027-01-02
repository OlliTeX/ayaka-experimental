// A colour as the browser computes it, e.g. #ffffff as rgb(255, 255, 255), to
// compare with a computed style
export function cssColor(color: string) {
  const element = document.createElement('div')
  element.style.color = color
  return element.style.color
}
