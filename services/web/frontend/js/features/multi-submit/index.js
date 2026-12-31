import { preventResubmit } from '../form-helpers/hydrate-form'
import { disableElement, enableElement } from '../utils/disableElement'

document.querySelectorAll('[data-ol-multi-submit]').forEach(el => {
  const sources = el.querySelectorAll(
    '[data-ol-async-form], [data-ol-regular-form], [data-ol-slow-link]'
  )
  sources.forEach(childEl => {
    childEl.addEventListener('pending', () => {
      el.querySelectorAll('[data-ol-disabled-inflight]').forEach(disableElement)
    })
    childEl.addEventListener('idle', () => {
      el.querySelectorAll('[data-ol-disabled-inflight]').forEach(enableElement)
    })
  })
  preventResubmit(el, Array.from(sources))
})
