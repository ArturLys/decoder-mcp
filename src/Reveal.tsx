import { useEffect, useRef, useState } from 'react'

/** The one flourish: the cipher's own symbols settle into the message, left to right, once. */
export function Reveal({ from, to, play }: { from: string; to: string; play: boolean }) {
  const [settled, setSettled] = useState(play ? 0 : Infinity)
  const shown = useRef('')
  useEffect(() => {
    if (!play || shown.current === to || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      shown.current = to
      return setSettled(Infinity)
    }
    shown.current = to
    const start = performance.now()
    const length = Math.min(900, 350 + 6 * to.length)
    let frame = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / length)
      setSettled(t === 1 ? Infinity : (1 - (1 - t) ** 2) * to.length)
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [to, play])
  if (settled === Infinity) return <>{to}</>
  const pool = [...from.replace(/\s/g, '')]
  const chars = [...to]
  const at = Math.floor(settled)
  return (
    <>
      {chars.slice(0, at).join('')}
      <span className="unsettled" aria-hidden>
        {chars.slice(at).map((c, i) => (/\s/.test(c) ? c : (pool[(i * 7 + at) % pool.length] ?? c))).join('')}
      </span>
    </>
  )
}
