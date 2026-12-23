import { useMemo } from 'react'
import { EN_FREQ } from './engine/poly'
import { fingerprint } from './engine/fingerprint'
import { identify } from './engine/identify'

/** What a codebreaker would tell you before trying a single key: the likely cipher with its reason, and the letters. */
export function Intel({ input }: { input: string }) {
  const { fp, clues, letters, n } = useMemo(() => {
    const fp = fingerprint(input)
    const letters = new Array<number>(26).fill(0)
    for (const ch of input.toLowerCase()) {
      const i = ch.charCodeAt(0) - 97
      if (ch.length === 1 && i >= 0 && i < 26) letters[i]++
    }
    return { fp, clues: identify(input, fp), letters, n: letters.reduce((a, b) => a + b, 0) }
  }, [input])
  const showLetters = n >= 20 && n > 0.6 * input.replace(/\s/g, '').length
  const top = showLetters ? Math.max(0.13, ...letters.map((x) => x / n)) : 0
  const symbols = showLetters ? [] : (clues.top ?? []).slice(0, 24)
  if (!clues.guesses.length && !showLetters && symbols.length < 4) return null
  const facts: [string, string][] = [
    ['Length', `${fp.length - fp.counts.spaces}`],
    ['Different symbols', `${fp.distinct}`],
    ...(fp.ioc !== null && n >= 20 ? [['Coincidence', `${fp.ioc} (English 0.066, noise 0.038)`] as [string, string]] : []),
    ...(clues.grids ? [['Fits a grid of', clues.grids] as [string, string]] : []),
    ...(clues.missing ? [['Never used', clues.missing.toUpperCase()] as [string, string]] : []),
    ...(clues.pairs ? [['Repeated pairs', `${clues.pairs.repeats}, chance ${clues.pairs.chance}`] as [string, string]] : []),
  ]
  return (
    <section className="intel">
      <div>
        <h2>What it looks like</h2>
        {clues.guesses.length ? (
          <ol className="guesses">
            {clues.guesses.slice(0, 3).map((g) => (
              <li key={g.name}>
                <p>
                  <strong>{g.name}</strong>
                  <span className="sure">{Math.round(g.weight * 100)}%</span>
                </p>
                <p className="why">{g.why}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="why">Nothing stands out.</p>
        )}
      </div>
      <div>
        {showLetters ? (
          <figure>
            <div className="bars" role="img" aria-label="How often each letter is used, against English">
              {letters.map((x, i) => (
                <span key={i} title={`${String.fromCharCode(65 + i)}: ${x}`}>
                  <i style={{ height: `${(100 * x) / n / top}%` }} />
                  <u style={{ bottom: `${(100 * EN_FREQ[i]) / top}%` }} />
                  <b>{String.fromCharCode(65 + i)}</b>
                </span>
              ))}
            </div>
            <figcaption>Letters used here, and the marks where English would have them</figcaption>
          </figure>
        ) : (
          symbols.length > 3 && (
            <figure>
              <div className="bars" role="img" aria-label="How often each symbol is used">
                {symbols.map((s) => (
                  <span key={s.symbol} title={`${s.symbol}: ${s.times}`}>
                    <i style={{ height: `${(100 * s.times) / symbols[0].times}%` }} />
                    <b>{s.symbol}</b>
                  </span>
                ))}
              </div>
              <figcaption>Most used symbols</figcaption>
            </figure>
          )
        )}
        <dl>
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}
