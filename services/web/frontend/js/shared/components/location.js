// window location-related functions in a separate module so they can be mocked/stubbed in tests

export const location = {
  get href() {
     
    return window.location.href
  },
  assign(url) {
     
    window.location.assign(url)
  },
  replace(url) {
     
    window.location.replace(url)
  },
  reload() {
     
    window.location.reload()
  },
  setHash(hash) {
    window.location.hash = hash
  },
  toString() {
     
    return window.location.toString()
  },
}
