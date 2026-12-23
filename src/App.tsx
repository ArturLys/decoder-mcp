import { useEffect, useMemo, useRef, useState } from 'react'
import { settingsForSeconds } from './engine/budget'
import { decode, skimList, type Judged, type RunState } from './engine/decode'
import { hiddenInFile, type Found } from './engine/files'
import { looksLikeId } from './engine/fingerprint'
import { strength } from './engine/instinct'
import { LANG_NAMES, type LangChoice } from './engine/score'
import { load, save, type Settings } from './engine/settings'
import { SettingsPanel } from './SettingsPanel'
import { accessKey, api, ownKey, setAccessKey, setOwnKey } from './access'
import { Bench } from './Bench'
import { EXAMPLES, type Example } from './examples'
import { Intel } from './Intel'
import { Reveal } from './Reveal'

const REPO = 'https://github.com/ArturLys/decoder-mcp'

// the solve-time slider: exponential stops, one number drives every budget
const STOPS = [1, 3, 10, 30, 60]
const stopLabel = (s: number) => (s < 60 ? `${s} s` : `${s / 60} min`)
const UI_KEY = 'decoder.ui.v1'
type Ui = { stop: number; manual: boolean }
function loadUi(): Ui {
  const d: Ui = { stop: 0, manual: false }
  try {
    const v = JSON.parse(localStorage.getItem(UI_KEY) || 'null')
    if (v && typeof v === 'object')
      return {
        stop: Number.isInteger(v.stop) && v.stop >= 0 && v.stop < STOPS.length ? v.stop : d.stop,
        manual: v.manual === true,
      }
  } catch {
    /* private window or junk: defaults */
  }
  return d
}

const pct = (x: number) => `${Math.round(x * 100)}%`
function Chain({ c }: { c: Judged }) {
  if (c.chain.length === 0) return null
  return (
    <ol className="chain">
      {c.chain.map((s, i) => (
        <li key={i}>
          {s.label}
          {s.detail && <em>{s.detail}</em>}
        </li>
      ))}
    </ol>
  )
}

const PHASE: Record<RunState['phase'], string> = {
  searching: 'Searching',
  judging: 'Instinct is glancing over the results',
  digging: 'Nothing certain yet, digging deeper',
  thinking: 'Gemini is thinking it over',
  done: '',
}

export default function App() {
  const [input, setInput] = useState('')
  const [lang, setLang] = useState<LangChoice>('auto')
  const [run, setRun] = useState<RunState | null>(null)
  const [copied, setCopied] = useState(false)
  const [settings, setSettings] = useState<Settings>(load)
  const [panel, setPanel] = useState(false)
  const [ui, setUi] = useState<Ui>(loadUi)
  const changeUi = (patch: Partial<Ui>) => {
    const next = { ...ui, ...patch }
    setUi(next)
    try {
      localStorage.setItem(UI_KEY, JSON.stringify(next))
    } catch {
      /* not saved, still works */
    }
  }
  const seconds = STOPS[ui.stop]
  // the slider sets the budgets unless they're set by hand in Advanced; module switches always apply
  const effective = useMemo(() => (ui.manual ? settings : settingsForSeconds(seconds, settings)), [ui.manual, seconds, settings])
  const changeSettings = (s: Settings) => {
    setSettings(s)
    save(s)
  }
  const abort = useRef<AbortController | null>(null)

  // what was found inside a pasted link or an opened file, and which find is being decoded
  const [file, setFile] = useState<{ name: string; kind: string; found: Found[]; pick: number } | null>(null)
  const [fileError, setFileError] = useState('')
  // a file opened from the picker leaves the text box empty: that empty box must not wipe its result
  const fromPicker = useRef(false)

  const run1 = (text: string, from = 0) => {
    abort.current?.abort()
    if (!text.trim()) {
      setRun(null)
      return
    }
    const ac = new AbortController()
    abort.current = ac
    decode(text, lang, effective, (s) => !ac.signal.aborted && setRun(s), ac.signal, from)
  }

  const openBytes = (name: string, bytes: Uint8Array, type = '') => {
    let kind: string
    let found: Found[]
    if (/text\/html/.test(type)) {
      const html = new TextDecoder().decode(bytes)
      const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').trim()
      ;[kind, found] = ['web page', text ? [{ where: 'page text', text }] : []]
    } else ({ kind, found } = hiddenInFile(bytes))
    found = found.filter((f) => f.text)
    setFile({ name, kind, found, pick: 0 })
    setFileError(found.length ? '' : `Nothing readable was hidden in this ${kind}.`)
    if (found.length) run1(found[0].text)
    else setRun(null)
  }

  const start = async (text: string, from = 0) => {
    // a link: fetch it through this copy's server and look inside. With no server, some sites let the page itself read them
    if (/^https?:\/\/\S+$/.test(text.trim())) {
      abort.current?.abort()
      setFileError('Fetching the link…')
      try {
        const r = await api(`/api/fetch?url=${encodeURIComponent(text.trim())}`)
        if (!/json/.test(r.headers.get('content-type') ?? '')) {
          const d = await fetch(text.trim()).catch(() => null)
          if (!d?.ok) throw new Error('that site won’t let another page read it. Save the file and open it here instead.')
          openBytes(text.trim(), new Uint8Array(await d.arrayBuffer()), d.headers.get('content-type') ?? '')
          return
        }
        const j = await r.json()
        if (!r.ok) throw new Error(j?.error?.message || `status ${j?.status ?? r.status}`)
        const bin = atob(j.base64)
        openBytes(text.trim(), Uint8Array.from(bin, (c) => c.charCodeAt(0)), j.type)
      } catch (e) {
        setFile(null)
        setFileError(`Couldn't fetch the link: ${e instanceof Error ? e.message : String(e)}`)
      }
      return
    }
    setFile(null)
    setFileError('')
    run1(text, from)
  }

  // decode as you type, a beat after you stop
  useEffect(() => {
    if (!input.trim() && fromPicker.current) return
    fromPicker.current = false
    const t = setTimeout(() => start(input), 350)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input, lang, effective])

  const [idea, setIdea] = useState({ steps: '', word: '', alphabet: '' })
  const pick = (e: Example) => {
    changeUi({ stop: e.stop })
    setInput(e.input)
    setIdea({ steps: '', word: e.word ?? '', alphabet: '' })
  }

  const best = run?.results[0]
  const busy = run && run.phase !== 'done'
  // settled: a few alternatives. Not settled: a long list to skim, because a person spots the real one faster than any scorer
  const readable = run?.results.filter((c) => c.final >= 0.1 && c.chain.length) ?? []
  const others = readable.filter((c) => c !== best).slice(0, run?.confident ? 3 : 4)
  const skim = run && !busy && !run.confident ? skimList(readable, 50).filter((c) => c !== best && !others.includes(c)) : []
  // Instinct's pick is a hunch, not a decode: the page says which of the two it is
  const hunch = !!run && !run.confident && !!best?.hunch && strength(best.hunch) >= 0.5
  // it reads, and chance alone would need thousands of tries to make it: only a near twin keeps it from being sure
  const likely = !!run && !run.confident && !!best?.chain.length && best.margin >= 4 && best.raw >= 0.55
  const nothing = !!run && !run.confident && (best?.final ?? 0) < 0.1
  const verdict = !run ? '' : run.confident ? (best?.chain.length ? 'Decoded' : 'Already plain') : nothing ? 'Not solved' : likely ? 'Very likely' : hunch ? 'Instinct says' : 'Best guess'
  // a static copy has no server to ask, and no key of its own
  const locked = !ownKey() && /access key|\b40[45]\b/.test(`${run?.instinctError ?? ''} ${run?.geminiError ?? ''}`)

  const copy = async (text = best?.text) => {
    if (!text) return
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }

  const basics = (
    <details open>
      <summary>Basics</summary>
      <div className="basics">
          <label>
            Language
            <select value={lang} onChange={(e) => setLang(e.target.value as LangChoice)}>
              <option value="auto">Auto-detect</option>
              {Object.entries(LANG_NAMES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label title="Kept in this browser and sent to Google only">
            Gemini key
            <input type="password" defaultValue={ownKey()} onChange={(e) => setOwnKey(e.target.value)} placeholder="turns Instinct on" autoComplete="off" />
          </label>
          <label title="Only for a copy with its own server">
            Access key
            <input type="password" defaultValue={accessKey()} onChange={(e) => setAccessKey(e.target.value)} placeholder="not needed here" autoComplete="off" />
          </label>
        </div>
    </details>
  )

  const source = file ? file.found[file.pick]?.text ?? '' : input
  return (
    <main>
      <header>
        <h1>Decoder</h1>
        <p>Paste a code you can’t read. It tries thousands of ways to read it, and tells you what it looks like when none of them work.</p>
        <nav>
          <a href={REPO}>Source</a>
          <a href={`${REPO}#use-it-from-an-ai`}>Use it from an AI</a>
          <button onClick={() => setPanel(true)} aria-expanded={panel}>
            Settings
          </button>
        </nav>
      </header>

      <section className="input">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && start(input)}
          placeholder="Any code, cipher or odd text. Or a link to an image or file."
          aria-label="The code to read"
          spellCheck={false}
          autoFocus
        />
        <div className="controls">
          <div className="time" role="radiogroup" aria-label="Time to spend">
            {STOPS.map((x, i) => (
              <button key={x} role="radio" aria-checked={i === ui.stop && !ui.manual} disabled={ui.manual} onClick={() => changeUi({ stop: i })}>
                {stopLabel(x)}
              </button>
            ))}
          </div>
          <button
            className="switch"
            role="switch"
            aria-checked={settings.instinct.enabled}
            title="When nothing is proven, a quick AI glance moves the line that makes sense to the top"
            onClick={() => changeSettings({ ...settings, instinct: { ...settings.instinct, enabled: !settings.instinct.enabled } })}
          >
            <i aria-hidden />
            Instinct
          </button>
          <label className="file-pick">
            Open a file
            <input
              type="file"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (!f) return
                fromPicker.current = true
                setInput('')
                openBytes(f.name, new Uint8Array(await f.arrayBuffer()), f.type)
              }}
            />
          </label>
        </div>
      </section>

      {!source.trim() && (
        <section className="examples">
          <h2>Or start with one of these</h2>
          <ul>
            {EXAMPLES.map((e) => (
              <li key={e.name}>
                <button onClick={() => pick(e)}>
                  <strong>{e.name}</strong>
                  {e.when && <time>{e.when}</time>}
                  <span>{e.about}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {fileError && <p className="muted">{fileError}</p>}
      {file && file.found.length > 0 && (
        <section className="found">
          <h2>
            Inside {file.name.length > 60 ? `…${file.name.slice(-57)}` : file.name} ({file.kind})
          </h2>
          <ul>
            {file.found.map((f, i) => (
              <li key={i}>
                <button
                  aria-pressed={i === file.pick}
                  onClick={() => {
                    setFile({ ...file, pick: i })
                    run1(f.text)
                  }}
                >
                  {f.where}
                </button>
                <span>{f.text.length > 160 ? `${f.text.slice(0, 160)}…` : f.text}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {run && (
        <section className={`answer ${busy ? 'busy' : run.confident || likely ? 'sure' : ''}`}>
          <div className="answer-head" aria-live="polite">
            <strong>{busy ? (run.tried ? PHASE[run.phase] : 'Loading the word lists') : verdict}</strong>
            {run.tried > 0 && (
              <span>
                {run.tried.toLocaleString('en')} tried in {(run.ms / 1000).toFixed(1)} s
                {run.instinctLines > 0 && `, Instinct read ${run.instinctLines}`}
              </span>
            )}
            {!busy && !nothing && best && <button onClick={() => copy()}>{copied ? 'Copied' : 'Copy'}</button>}
          </div>
          <div className="progress" aria-hidden>
            <span style={{ transform: `scaleX(${busy && !ui.manual ? Math.min(1, run.ms / 1000 / seconds) : busy ? 0.5 : 0})` }} />
          </div>
          {best && !nothing ? (
            <>
              <p className="answer-text" dir="auto">
                <Reveal from={source} to={best.text} play={!busy && (run.confident || likely)} />
              </p>
              <Chain c={best} />
            </>
          ) : (
            !busy && <p className="note">Nothing that came out reads like a language. What it looks like is below, and you can try an idea of your own.</p>
          )}
          {!busy && !run.confident && !nothing && (
            <p className="note">
              {likely
                ? 'It reads, and chance would hardly make it. A near twin is all that keeps it from being certain.'
                : hunch
                  ? 'Several keys give real words here, so nothing proves this one. Instinct picked it because it makes sense.'
                  : 'Nothing proved itself. Check the lines below, or give it more time.'}
            </p>
          )}
          {best?.chain[0]?.id === 'gemini' && run.gemini && run.gemini.steps.length > 0 && (
            <details>
              <summary>How Gemini got there ({pct(run.gemini.confidence)} sure)</summary>
              <ol>
                {run.gemini.steps.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            </details>
          )}
          {!busy && !run.confident && run.gemini?.note && <p className="note">Gemini: {run.gemini.note}</p>}
          {!busy && !run.confident && !file && looksLikeId(input) && <p className="note">It looks like {looksLikeId(input)}. Decoding was still tried in full: an ID can hide a code.</p>}
          {locked ? (
            <p className="note">Instinct needs a Gemini key here: add yours in Settings. Everything else works without one.</p>
          ) : (
            <>
              {run.instinctError && <p className="note">Instinct couldn’t look this time: {run.instinctError}</p>}
              {run.geminiError && <p className="note">Gemini couldn’t help this time: {run.geminiError}</p>}
            </>
          )}
        </section>
      )}

      {others.length > 0 && !busy && (
        <section className="lines">
          <h2>{run?.confident ? 'Close calls' : 'Other readings'}</h2>
          {!run?.confident && <p className="muted">You’ll spot the right one faster than any score. Click a line to copy it.</p>}
          <ol>
            {[...others, ...skim].map((c) => (
              <li key={c.text}>
                <button onClick={() => copy(c.text)}>
                  <span dir="auto" className={c.hunch && c.hunch.sense > 0.5 ? 'liked' : undefined}>
                    {c.text.length > 160 ? c.text.slice(0, 160) + '…' : c.text}
                  </span>
                  <small>{c.chain.map((s) => s.label).join(' → ')}</small>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {source.trim().length >= 4 && <Intel input={source} />}
      {source.trim() && <Bench input={source} {...idea} onChange={(p) => setIdea({ ...idea, ...p })} />}

      {panel && (
        <>
          <div className="scrim" onClick={() => setPanel(false)} />
          <SettingsPanel settings={settings} onChange={changeSettings} onClose={() => setPanel(false)} manual={ui.manual} onManual={(manual) => changeUi({ manual })} top={basics} />
        </>
      )}
    </main>
  )
}
