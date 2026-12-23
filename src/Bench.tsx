import { useEffect, useRef, useState } from 'react'
import { STEPS } from './engine/bench'
import type { BenchReply } from './engine/benchWorker'

const pct = (x: number) => `${Math.round(x * 100)}%`
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)

/** Try your own idea: steps typed left to right, or a word you expect. Answers as you type. */
export function Bench({ input, steps, word, alphabet, onChange }: { input: string; steps: string; word: string; alphabet: string; onChange: (p: { steps?: string; word?: string; alphabet?: string }) => void }) {
  const [reply, setReply] = useState<BenchReply | null>(null)
  const [busy, setBusy] = useState(false)
  const worker = useRef<Worker | null>(null)
  const id = useRef(0)

  useEffect(() => {
    if (!input.trim() || (!steps.trim() && word.trim().length < 3)) return void setReply(null)
    const t = setTimeout(() => {
      // a newer question: whatever the last one was still working on no longer matters
      if (busy) worker.current?.terminate(), (worker.current = null)
      const w = (worker.current ??= new Worker(new URL('./engine/benchWorker.ts', import.meta.url), { type: 'module' }))
      const mine = ++id.current
      setBusy(true)
      w.onmessage = (e: MessageEvent<BenchReply>) => {
        if (e.data.id !== mine) return
        setReply(e.data)
        setBusy(false)
      }
      w.postMessage({ id: mine, input, steps, word, alphabet })
    }, 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input, steps, word, alphabet])
  useEffect(() => () => worker.current?.terminate(), [])

  const add = (usage: string) => onChange({ steps: steps.trim() ? `${steps.trim().replace(/\|$/, '').trim()} | ${usage}` : usage })

  return (
    <section className="bench">
      <h2>Try your own idea</h2>
      <div className="bench-row">
        <label>
          <span>Steps</span>
          <input value={steps} onChange={(e) => onChange({ steps: e.target.value })} placeholder="reverse | columnar ZEBRA | atbash" spellCheck={false} autoComplete="off" />
        </label>
        <label>
          <span>A word you expect</span>
          <input value={word} onChange={(e) => onChange({ word: e.target.value })} placeholder="berlin" spellCheck={false} autoComplete="off" />
        </label>
        {word.trim() && (
          <label className="narrow">
            <span>Alphabet keyword</span>
            <input value={alphabet} onChange={(e) => onChange({ alphabet: e.target.value })} placeholder="none" spellCheck={false} autoComplete="off" />
          </label>
        )}
      </div>
      <details className="steps">
        <summary>All steps</summary>
        <p>Leave the key out and the step finds one itself. A ? tries every number.</p>
        <ul>
          {Object.entries(STEPS).map(([name, s]) => (
            <li key={name}>
              <button onClick={() => add(s.usage)}>{s.usage}</button>
              <span>{s.about}</span>
            </li>
          ))}
        </ul>
      </details>
      <div className={busy ? 'bench-out busy' : 'bench-out'} aria-live="polite">
        {reply?.done.map((d, i) => (
          <div key={i} className="bench-step">
            <p className="what">
              <strong>{d.step}</strong>
              {d.picked && <span>{d.picked}</span>}
              <span className={d.score >= 0.6 ? 'good' : undefined}>reads {pct(d.score)}</span>
              {d.pairs && d.score < 0.6 && (
                <span title="Neighbours that come back. When this climbs well above chance, the order is right even if the letters aren't yet.">
                  {d.pairs.repeats} repeated pairs, chance {d.pairs.chance}
                </span>
              )}
            </p>
            <p className="text">{short(d.text, i === reply.done.length - 1 ? 1500 : 160)}</p>
          </div>
        ))}
        {reply?.error && <p className="problem">{reply.error}</p>}
        {reply?.hits && (reply.hits.length ? (
          reply.hits.map((h, i) => (
            <div key={i} className="bench-step">
              <p className="what">
                <strong>{h.how}</strong>
                <span>
                  key <b>{h.key}</b>
                </span>
                <span>at letter {h.at}</span>
                <span className={h.worth >= 2 ? 'good' : undefined}>{h.worth >= 2 ? 'worth a look' : 'could be chance'}</span>
              </p>
              <p className="text">{short(h.text, 400)}</p>
            </div>
          ))
        ) : (
          <p className="problem">“{word}” fits nowhere better than chance, for Vigenère, Beaufort or XOR.</p>
        ))}
      </div>
    </section>
  )
}
