// The batch judge: one Gemini prompt (flash-lite racing flash, see raceGemini) with the top few hundred candidates, one line each
// (chain + text), and it picks the real message. The cheap scorer can bury the right reading far down
// (a "lvl352" under shuffled letters); one look over the whole list finds it. Behind settings.gemini.batch.
import { GEMINI_BATCH_SYSTEM, getGeminiTransport } from './gemini'
import type { Candidate } from './search'

export interface BatchResult {
  picks: BatchPick[]
  /** the Gemini model that answered (the race in server/handlers.ts picks it) */
  model?: string
}

export interface BatchPick {
  text: string
  /** Gemini's confidence that this is the hidden message, 0..1 */
  confidence: number
}

const LINE_CHARS = 120
const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const chainOf = (c: Candidate) => c.chain.map((s) => (s.detail ? `${s.label} (${s.detail})` : s.label)).join(' > ') || 'as is'

/** The lines Gemini reads: deduped (same letters and digits = same reading, the first kept), in the
 *  given order, at most `max`. */
export function batchLines(cands: Candidate[], max: number): { id: string; cand: Candidate; line: string }[] {
  const seen = new Set<string>()
  const out: { id: string; cand: Candidate; line: string }[] = []
  for (const c of cands) {
    if (out.length >= max) break
    const k = norm(c.text) || c.text
    if (seen.has(k)) continue
    seen.add(k)
    const id = `c${out.length + 1}`
    const text = c.text.length > LINE_CHARS ? `${c.text.slice(0, LINE_CHARS)}…` : c.text
    out.push({ id, cand: c, line: `${id} | ${chainOf(c)} | ${JSON.stringify(text)}` })
  }
  return out
}

/** One prompt, every line; back come the picks, best first (at most 5). Unknown ids are dropped. */
export async function batchJudge(input: string, cands: Candidate[], max = 500, signal?: AbortSignal): Promise<BatchResult> {
  const lines = batchLines(cands, max)
  if (!lines.length) return { picks: [] }
  const prompt = [
    'INPUT (exactly as pasted, between the markers):',
    '<<<',
    input.slice(0, 2000),
    '>>>',
    '',
    `The engine decoded it ${lines.length} ways. One line each: id | decode chain | result.`,
    ...lines.map((l) => l.line),
  ].join('\n')
  // flash-lite and flash race: flash-lite's answer if it is done before flash says its first word
  const res = await getGeminiTransport()({ system: GEMINI_BATCH_SYSTEM, prompt, thinking: 'low', race: true }, signal)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const j = res.json as any
  if (!res.ok) throw new Error(j?.error?.message || `Gemini ${res.status}`)
  const text: string = (j?.candidates?.[0]?.content?.parts ?? []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? '').join('')
  let picks: unknown
  try {
    picks = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? '').picks
  } catch {
    throw new Error('Gemini did not answer the batch in the agreed format')
  }
  const byId = new Map(lines.map((l) => [l.id, l.cand]))
  const out: BatchPick[] = []
  for (const p of Array.isArray(picks) ? picks : []) {
    const c = byId.get(String(p?.id))
    const confidence = typeof p?.confidence === 'number' ? Math.max(0, Math.min(1, p.confidence)) : 0
    if (c && !out.some((o) => o.text === c.text)) out.push({ text: c.text, confidence })
    if (out.length >= 5) break
  }
  return { picks: out, model: typeof j?.modelUsed === 'string' ? j.modelUsed : undefined }
}
