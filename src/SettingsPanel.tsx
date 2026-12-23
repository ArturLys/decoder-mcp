import type { ReactNode } from 'react'
import { GOOD, GUARD_PARAMS, INSTINCT_PARAMS, SEARCH_PARAMS, defaults, type Settings } from './engine/settings'
import { TRANSFORMS, type Group, type ParamDef } from './engine/transforms'

function NumberField({ def, value, onChange }: { def: ParamDef; value: number; onChange: (v: number) => void }) {
  const changed = value !== def.default
  return (
    <label className="field">
      <span className="field-label">
        {def.label}
        {def.hint && <small>{def.hint}</small>}
      </span>
      <input
        type="number"
        min={def.min}
        max={def.max}
        step={def.step ?? 1}
        value={value}
        className={changed ? 'changed' : ''}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (!Number.isNaN(v)) onChange(Math.min(def.max, Math.max(def.min, v)))
        }}
      />
    </label>
  )
}

function Toggle({ label, on, onChange, hint, disabled }: { label: string; on: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return (
    <label className={`toggle ${disabled ? 'disabled' : ''}`}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="field-label">
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  )
}

const GROUPS: Group[] = ['Encodings', 'Ciphers', 'Keypads & signals', 'Cleanup']

export function SettingsPanel({
  settings,
  onChange,
  onClose,
  manual,
  onManual,
  top,
}: {
  settings: Settings
  onChange: (s: Settings) => void
  onClose: () => void
  /** budgets come from these numbers instead of the time slider */
  manual: boolean
  onManual: (v: boolean) => void
  /** the everyday bits (language, examples, access key), shown first */
  top?: ReactNode
}) {
  const set = (fn: (s: Settings) => void) => {
    const next = structuredClone(settings)
    fn(next)
    onChange(next)
  }
  const d = defaults()
  const allOn = (g: Group) => TRANSFORMS.filter((t) => t.group === g).every((t) => settings.modules[t.id].on)

  return (
    <aside className="panel" aria-label="Settings">
      <div className="panel-head">
        <h2>Settings</h2>
        <div>
          <button onClick={() => onChange(d)}>Reset</button>
          <button onClick={onClose} aria-label="Close settings">
            Close
          </button>
        </div>
      </div>

      {top}

      <details open>
        <summary>Search</summary>
        <Toggle
          label="Set budgets by hand"
          hint={manual ? 'the numbers below are used; the time slider is off' : 'off: the time slider sets rounds, times, depths and how much Instinct reads'}
          on={manual}
          onChange={onManual}
        />
        {SEARCH_PARAMS.map((p) => (
          <NumberField key={p.key} def={p} value={settings.search[p.key]} onChange={(v) => set((s) => void (s.search[p.key] = v))} />
        ))}
      </details>

      <details open>
        <summary>Instinct</summary>
        <Toggle
          label="Skim the results with Decision 2"
          hint="Google's decision model reads a few hundred results at a glance and lifts the ones that make sense; it never declares anything decoded"
          on={settings.instinct.enabled}
          onChange={(v) => set((s) => void (s.instinct.enabled = v))}
        />
        {INSTINCT_PARAMS.map((p) => (
          <NumberField key={p.key} def={p} value={settings.instinct[p.key]} onChange={(v) => set((s) => void (s.instinct[p.key] = v))} />
        ))}
        <NumberField def={GOOD} value={settings.good} onChange={(v) => set((s) => void (s.good = v))} />
      </details>

      <details>
        <summary>Guards against fake wins</summary>
        {GUARD_PARAMS.map((p) => (
          <NumberField key={p.key} def={p} value={settings.guards[p.key]} onChange={(v) => set((s) => void (s.guards[p.key] = v))} />
        ))}
      </details>

      <details>
        <summary>Gemini</summary>
        <Toggle
          label="Ask Gemini when nothing convinces"
          hint="gemini-flash-lite-latest reasons about the input; the time slider sets how hard it thinks"
          on={settings.gemini.enabled}
          onChange={(v) => set((s) => void (s.gemini.enabled = v))}
        />
        <label className="field">
          <span className="field-label">Thinking (when budgets are set by hand)</span>
          <select value={settings.gemini.thinking} onChange={(e) => set((s) => void (s.gemini.thinking = e.target.value as Settings['gemini']['thinking']))}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </label>
      </details>

      {GROUPS.map((g) => (
        <details key={g} open>
          <summary>{g}</summary>
          <Toggle
            label="All on"
            on={allOn(g)}
            onChange={(v) => set((s) => TRANSFORMS.filter((t) => t.group === g).forEach((t) => (s.modules[t.id].on = v)))}
          />
          {TRANSFORMS.filter((t) => t.group === g).map((t) => {
            const m = settings.modules[t.id]
            return (
              <div key={t.id} className={`module ${m.on ? '' : 'off'}`}>
                <Toggle label={t.label} hint={t.about} on={m.on} onChange={(v) => set((s) => void (s.modules[t.id].on = v))} />
                {m.on && t.params && (
                  <div className="module-params">
                    {t.params.map((p) => (
                      <NumberField key={p.key} def={p} value={m[p.key] as number} onChange={(v) => set((s) => void (s.modules[t.id][p.key] = v))} />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </details>
      ))}
    </aside>
  )
}
