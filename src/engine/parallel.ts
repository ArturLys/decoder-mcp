// The page's search on several cores: every worker takes its share of the first steps and digs its own
// branches until the time is up or one of them has a proven answer, then the finds are merged. The workers stay up between runs.
import type { Candidate, SearchFn, SearchResult } from './search'

/** How many workers to use: most of the cores, fewer on a phone (each holds the language data). */
export function defaultCores(): number {
  const n = navigator.hardwareConcurrency || 2
  const phone = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)
  return Math.max(1, Math.min(phone ? 3 : 8, n - 1))
}

let pool: Worker[] = []
let nextId = 1

function workers(n: number): Worker[] {
  while (pool.length < n) pool.push(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }))
  return pool.slice(0, n)
}

/** Start the workers early, so the first run doesn't pay for loading the language data. */
export const warmUp = (n: number) => void workers(n)

export function parallelSearch(cores: () => number): SearchFn {
  return (input, opts) => {
    const n = Math.max(1, cores())
    const ws = workers(n)
    const { signal, onProgress, ...rest } = opts
    const tried = new Array<number>(n).fill(0)
    const trying = new Array<string>(n).fill('starting')
    let best: Candidate | null = null
    const ids: number[] = []
    // one core ended early on a reading that proves itself (the same bar search() stops at): the others get a moment
    // to come up with a rival, then stop as well
    let stopping = false
    const proven = (r: SearchResult) => !rest.deep && r.candidates.some((c) => c.chain.length > 0 && c.margin >= 8 && (c.local >= 0.78 || (c.keys <= 3 && c.raw >= 0.6)))
    const stopAll = () => {
      if (stopping) return
      stopping = true
      setTimeout(() => ws.forEach((w, i) => w.postMessage({ type: 'abort', id: ids[i] })), 200)
    }
    const runs = ws.map(
      (w, index) =>
        new Promise<SearchResult>((resolve, reject) => {
          const id = nextId++
          ids[index] = id
          const onAbort = () => w.postMessage({ type: 'abort', id })
          signal?.addEventListener('abort', onAbort, { once: true })
          const listen = (e: MessageEvent) => {
            const m = e.data
            if (m.id !== id) return
            if (m.type === 'progress') {
              tried[index] = m.tried
              trying[index] = m.trying
              if (!best || m.best.local > best.local) best = m.best
              onProgress?.(tried.reduce((a, b) => a + b, 0), { trying: trying[0], best: best!, cores: [...trying] })
              return
            }
            w.removeEventListener('message', listen)
            signal?.removeEventListener('abort', onAbort)
            if (m.type === 'done') {
              tried[index] = m.result.tried
              trying[index] = 'done'
              if (proven(m.result)) stopAll()
              resolve(m.result)
            } else reject(new Error(m.message))
          }
          w.addEventListener('message', listen)
          w.postMessage({ type: 'run', id, input, opts: { ...rest, shard: n > 1 ? { index, count: n } : undefined } })
        }),
    )
    return Promise.all(runs).then((results) => {
      // the same text found by several workers: keep its best reading
      const byText = new Map<string, Candidate>()
      for (const r of results)
        for (const c of r.candidates) {
          const old = byText.get(c.text)
          if (!old || c.local > old.local || (c.local === old.local && c.chain.length < old.chain.length)) byText.set(c.text, c)
        }
      const candidates = [...byText.values()].sort((x, y) => y.local - x.local || x.chain.length - y.chain.length).slice(0, rest.keep ?? 60)
      return { candidates, tried: results.reduce((a, r) => a + r.tried, 0), ms: Math.max(...results.map((r) => r.ms)) }
    })
  }
}
