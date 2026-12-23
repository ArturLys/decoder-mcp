// One search worker for the page: runs its share of a round and reports back.
import { search, type SearchOptions } from './search'

type Run = { type: 'run'; id: number; input: string; opts: Omit<SearchOptions, 'signal' | 'onProgress'> }
type Abort = { type: 'abort'; id: number }

const running = new Map<number, AbortController>()
// the DOM typings give postMessage a target origin; a worker's has none
const post = (m: unknown) => (self as unknown as { postMessage: (m: unknown) => void }).postMessage(m)

self.onmessage = async (e: MessageEvent<Run | Abort>) => {
  const m = e.data
  if (m.type === 'abort') return running.get(m.id)?.abort()
  const ac = new AbortController()
  running.set(m.id, ac)
  let last = 0
  try {
    const result = await search(m.input, {
      ...m.opts,
      signal: ac.signal,
      onProgress: (tried, info) => {
        // a few updates a second is plenty for a progress screen
        const now = performance.now()
        if (now - last < 100) return
        last = now
        post({ type: 'progress', id: m.id, tried, trying: info.trying, best: info.best })
      },
    })
    post({ type: 'done', id: m.id, result })
  } catch (err) {
    post({ type: 'error', id: m.id, message: err instanceof Error ? err.message : String(err) })
  } finally {
    running.delete(m.id)
  }
}
