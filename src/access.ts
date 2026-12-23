// The hosted page's access key: the server routes (/api/instinct, /api/gemini, /api/fetch) want it when the
// server has DECODER_TOKEN set. Opening the page once as …/#key=XXX saves it; Advanced shows and edits it.
const STORE = 'decoder.access.v1'

export function accessKey(): string {
  try {
    return localStorage.getItem(STORE) || ''
  } catch {
    return ''
  }
}

export function setAccessKey(k: string) {
  try {
    if (k.trim()) localStorage.setItem(STORE, k.trim())
    else localStorage.removeItem(STORE)
  } catch {
    /* private window: the key lasts this visit only */
  }
}

// take the key out of the address bar so it isn't left in the history or a shared screenshot
const m = location.hash.match(/(?:^#|&)key=([^&]+)/)
if (m) {
  setAccessKey(decodeURIComponent(m[1]))
  history.replaceState(null, '', location.pathname + location.search)
}

// A copy without a server (a static page) can still use Instinct: with the visitor's own Gemini key, kept in this
// browser and sent to Google only.
const OWN = 'decoder.gemini.v1'
export function ownKey(): string {
  try {
    return localStorage.getItem(OWN) || ''
  } catch {
    return ''
  }
}
export function setOwnKey(k: string) {
  try {
    if (k.trim()) localStorage.setItem(OWN, k.trim())
    else localStorage.removeItem(OWN)
  } catch {
    /* private window */
  }
}

/** fetch for this app's own /api routes, with the access key added. */
export function api(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  const k = accessKey()
  if (k) headers.set('x-decoder-key', k)
  return fetch(url, { ...init, headers })
}
