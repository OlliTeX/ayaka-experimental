// Buttons and links stay focusable; their form or container blocks clicks
function keepsFocus(el) {
  return ['a', 'button'].includes(el.tagName.toLowerCase())
}

export function disableElement(el) {
  if (keepsFocus(el)) {
    el.classList.add('disabled')
  } else {
    el.disabled = true
  }
  el.setAttribute('aria-disabled', 'true')
}

export function enableElement(el) {
  if (keepsFocus(el)) {
    el.classList.remove('disabled')
  } else {
    el.disabled = false
  }
  el.removeAttribute('aria-disabled')
}
