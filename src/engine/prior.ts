// The chain prior: how likely a decode chain is in real life, before looking at what it produced.
// Base64 alone is everywhere; Base64 → Atbash → Base64 (windows-1251) is nobody's code. The numbers
// live in data/chain-prior.json so they can be tuned without touching code.
import table from './data/chain-prior.json'

export type StepKind = 'encoding' | 'cipher' | 'cleanup'
export interface PriorStep {
  id: string
  kind: StepKind
  detail?: string
}

type Costs = Record<string, number>
const T = table as unknown as {
  step: Record<StepKind, Costs>
  pair: Costs
  sandwich: Costs
  afterSubstitution: { ids: string[]; cost: number }
  charset: { legacy: number; utf16: number }
  lift: { amount: number; chains: string[] }
}

const LEGACY = /\b(windows-125\d|koi8-r|shift_jis|gbk|euc-kr)\b/i
const UTF16 = /UTF-16/i
const LIFT = new Set(T.lift.chains)
const SUBST = new Set(T.afterSubstitution.ids)

const stepCost = (s: PriorStep) => {
  const c = T.step[s.kind]
  return c[s.id] ?? c.default ?? 0
}

/** What the whole chain costs for being unusual (score units, ≥ 0 in practice), and how much an exact
 *  decode this common lifts its result (0 for anything else). Cleanup steps are invisible to both. */
export function chainPrior(chain: PriorStep[]): { cost: number; lift: number } {
  const steps = chain.filter((s) => s.kind !== 'cleanup')
  let cost = 0
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]
    cost += stepCost(s)
    if (s.detail && LEGACY.test(s.detail)) cost += T.charset.legacy
    else if (s.detail && UTF16.test(s.detail)) cost += T.charset.utf16
    if (i > 0) cost += T.pair[`${steps[i - 1].id}>${s.id}`] ?? 0
    // a cipher with encodings on both sides, anywhere before it and after it
    if (s.kind === 'cipher' && steps.slice(0, i).some((p) => p.kind === 'encoding') && steps.slice(i + 1).some((n) => n.kind === 'encoding'))
      cost += T.sandwich[s.id] ?? T.sandwich.default
    if (s.kind === 'cipher' && steps.slice(0, i).some((p) => SUBST.has(p.id))) cost += T.afterSubstitution.cost
  }
  const plain = steps.every((s) => !s.detail || !(LEGACY.test(s.detail) || UTF16.test(s.detail)))
  const lift = steps.length && plain && LIFT.has(steps.map((s) => s.id).join('>')) ? T.lift.amount : 0
  return { cost: Math.max(0, cost), lift }
}
