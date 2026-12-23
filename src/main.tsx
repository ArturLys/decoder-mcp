import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './index.css'
import App from './App.tsx'
import { callInstinct, askGeminiServer } from '../server/google'
import { api, ownKey } from './access'
import { setGeminiTransport } from './engine/gemini'
import { setInstinctTransport } from './engine/instinct'
import { setSearchImpl } from './engine/decode'
import { defaultCores, parallelSearch, warmUp } from './engine/parallel'
import { load } from './engine/settings'

// the engine's judges reach Google with the visitor's own key if there is one, else through this copy's server.
// A static copy has none: the first try finds out, and nothing is asked again
let noServer = false
async function askServer(url: string, body: unknown, signal?: AbortSignal) {
  if (noServer) return { ok: false, status: 404, json: null }
  const res = await api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })
  noServer = [404, 405, 501].includes(res.status) || !/json/.test(res.headers.get('content-type') ?? '')
  return noServer ? { ok: false, status: 404, json: null } : { ok: res.ok, status: res.status, json: await res.json().catch(() => null) }
}
setInstinctTransport((body, signal) => (ownKey() ? callInstinct(ownKey(), body, signal) : askServer('/api/instinct', body, signal)))
setGeminiTransport(async (body, signal) => {
  if (!ownKey()) return askServer('/api/gemini', body, signal)
  const r = await askGeminiServer(ownKey(), body, signal)
  return { ok: r.status < 300, status: r.status, json: r.json && typeof r.json === 'object' ? { ...r.json, modelUsed: r.model } : r.json }
})

// search on most of the cores, in workers, so the page stays smooth while it works
if (typeof Worker !== 'undefined') {
  const cores = () => load().search.cores || defaultCores()
  setSearchImpl(parallelSearch(cores))
  warmUp(cores())
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
