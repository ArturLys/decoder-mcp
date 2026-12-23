import { useEffect, useRef, useState } from 'react'
import type { BenchReply } from './engine/benchWorker'

/** Know a word that's in it? The word dragged through the code gives the key away. Answers as you type. */
export function Bench({ input, word, onChange }: { input: string; word: string; onChange: (word: string) => void }) {
  const [reply, setReply] = useState<BenchReply | null>(null)
  const worker = useRef<Worker | null>(null)
  const id = useRef(0)

  useEffect(() => {
    const mine = ++id.current
    if (!input.trim() || word.replace(/\s/g, '').length < 3) return void setReply(null)
    const t = setTimeout(() => {
      const w = (worker.current ??= new Worker(new URL('./engine/benchWorker.ts', import.meta.url), { type: 'module' }))
      w.onmessage = (e: MessageEvent<BenchReply>) => e.data.id === id.current && setReply(e.data)
      w.postMessage({ id: mine, input, word })
    }, 250)
    return () => clearTimeout(t)
  }, [input, word])
  useEffect(() => () => worker.current?.terminate(), [])

  return (
    <section className="bench">
      <label>
        <h2>Know a word that’s in it?</h2>
        <input value={word} onChange={(e) => onChange(e.target.value)} placeholder="A name, a place, “attack”…" spellCheck={false} autoComplete="off" />
      </label>
      <div aria-live="polite">
        {reply?.hits.map((h) => (
          <div key={h.how + h.key + h.at} className="bench-hit">
            <p className="text">{h.text.length > 400 ? `${h.text.slice(0, 400)}…` : h.text}</p>
            <p className="what">
              {h.how}, key <b>{h.key}</b>
            </p>
          </div>
        ))}
        {reply && !reply.hits.length && <p className="what">That word doesn’t seem to fit anywhere. Try another one.</p>}
      </div>
    </section>
  )
}
