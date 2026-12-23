// Cleanup: junk mixed into a code. A stray "!" after binary, a word stuck in front of Base64, a few
// characters dropped into the middle. Stripping odd characters is cheap and runs early; cutting at the ends
// and in the middle waits for the heavy turn, and the middle only when there's time to dig. Every cut costs
// score by how much it threw away, so cutting can't talk junk into a decode.
import type { Ctx, Out, Transform } from './transforms'

/** Character families a code is written in, most specific first. */
const FAMILIES: { name: string; ok: RegExp; minRun: number }[] = [
  { name: 'binary', ok: /[01]/, minRun: 7 },
  { name: 'Morse', ok: /[.\-·−_/|]/, minRun: 4 },
  { name: 'digits', ok: /[0-9,]/, minRun: 4 },
  { name: 'hex', ok: /[0-9a-fA-F]/, minRun: 6 },
  { name: 'Base32', ok: /[A-Z2-7=]/, minRun: 8 },
  { name: 'Base64', ok: /[A-Za-z0-9+/=_-]/, minRun: 8 },
]

/** Base64 looks random: upper and lower case both common, or digits. A run-on line of lower-case letters
 *  with a capital at the start is a sentence written together, not Base64. */
function base64ish(t: string): boolean {
  const letters = t.replace(/[^A-Za-z]/g, '')
  const upper = letters.replace(/[^A-Z]/g, '').length / Math.max(1, letters.length)
  const digits = t.replace(/[^0-9]/g, '').length / t.length
  return (upper > 0.2 && upper < 0.8) || digits > 0.05 || /[+/]/.test(t)
}

/** Looks like a whole, well-formed code: worth handing straight to the decoders. */
export function wellFormed(s: string): boolean {
  const t = s.trim()
  if (/^[01\s,]+$/.test(t)) {
    const n = t.replace(/[\s,]/g, '').length
    return n >= 7 && (n % 8 === 0 || n % 7 === 0)
  }
  if (/^[.\-\s/|]+$/.test(t)) return /[.\-]/.test(t)
  if (/^\d{1,3}([\s,]+\d{1,3})+$/.test(t)) return true
  if (/^(0x)?[0-9a-f\s:]+$/i.test(t)) {
    const n = t.replace(/^0x|[\s:]/gi, '').length
    return n >= 4 && n % 2 === 0
  }
  // padded Base64 comes in fours exactly ("zz" in front of "…cg==" breaks that); unpadded, never 4n+1
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(t) && t.length >= 8) return base64ish(t) && (t.endsWith('=') ? t.length % 4 === 0 : t.length % 4 !== 1)
  return false
}

/** Written in one code family, not words: a sentence is never "Base64 with junk". */
function isCode(t: string): boolean {
  if (/\p{L}{2,}\s+\p{L}{2,}/u.test(t)) return false
  const body = [...t].filter((c) => !/\s/.test(c))
  return (
    body.length > 0 &&
    FAMILIES.some(
      (f) => body.filter((c) => f.ok.test(c)).length / body.length >= 0.8 && ((f.name !== 'Base64' && f.name !== 'Base32') || base64ish(body.join(''))),
    )
  )
}

/** What throwing away `removed` of `total` characters costs. */
const costOf = (base: number, removed: number, total: number) => base + (removed / Math.max(1, total)) * 1.2

const show = (chars: string) => JSON.stringify(chars.length > 12 ? `${chars.slice(0, 12)}…` : chars)

/** Keep only one family's characters (and the spacing) when nearly everything already is that family. */
function strip(text: string): Out[] {
  const body = [...text].filter((c) => !/\s/.test(c))
  if (body.length < 8) return []
  const out: Out[] = []
  for (const f of FAMILIES) {
    const inFam = body.filter((c) => f.ok.test(c)).length
    const odd = body.length - inFam
    // nearly all of it, with something odd left over
    if (odd === 0 || inFam < f.minRun || inFam / body.length < 0.8) continue
    // a sentence with punctuation isn't "Base64 with stray commas", nor is a run-on one
    if ((f.name === 'Base64' || f.name === 'Base32') && (/\p{L}{2,}\s+\p{L}{2,}/u.test(text) || !base64ish(body.join('')))) continue
    const dropped = body.filter((c) => !f.ok.test(c)).join('')
    const kept = [...text].filter((c) => /\s/.test(c) || f.ok.test(c)).join('').replace(/\s{2,}/g, ' ').trim()
    if (kept === text.trim()) continue
    out.push({
      text: kept,
      detail: `kept the ${f.name}, dropped ${show(dropped)}`,
      promising: wellFormed(kept),
      cost: costOf(0.01, odd, body.length),
    })
    // the most specific family that fits is enough
    if (out.length >= 2) break
  }
  return out
}

/** Cut up to `max` characters off either end or both. */
function trim(text: string, ctx: Ctx): Out[] {
  const t = text.trim()
  const n = t.length
  const max = Math.min(ctx.num('maxTrim'), Math.floor(n / 3))
  // readable words don't get shaved: only a code that won't decode as it is
  if (n < 8 || (ctx.depth ?? 0) > 1 || !isCode(t) || wellFormed(t)) return []
  const out: Out[] = []
  for (let a = 0; a <= max; a++)
    for (let b = 0; b <= max - a; b++) {
      if (!a && !b) continue
      const s = t.slice(a, n - b).trim()
      if (s.length < 6) continue
      const cut = [a ? `${show(t.slice(0, a))} at the start` : '', b ? `${show(t.slice(n - b))} at the end` : ''].filter(Boolean).join(' and ')
      out.push({ text: s, detail: `cut ${cut}`, promising: wellFormed(s), cost: costOf(0.02, a + b, n) })
    }
  return out
}

/** Take out one run of 1…max characters anywhere inside. Only when digging deeper: it's n × max tries. */
function cut(text: string, ctx: Ctx): Out[] {
  const t = text.trim()
  const n = t.length
  if (n < 8 || n > 2000) return []
  const depth = ctx.depth ?? 0
  // past the first step, only on text that already half reads: junk is what's spoiling it
  if (depth > 1 || (depth === 1 && ctx.score(t) < 0.45)) return []
  // on a code (not words), only cuts that leave a well-formed code are worth a turn, so codes can afford
  // it from the first round (their own, smaller limit); text pays n × max tries and waits for digging
  const code = isCode(t)
  // (one stray letter in a page doesn't stop anybody reading it, and every cut of a page is scored)
  if (!code && (!ctx.deep || n > 300)) return []
  // a code that's already well-formed has nothing to cut: the decoders take it as it is
  if (code && wellFormed(t)) return []
  const max = Math.min(ctx.num(code ? 'maxCutCode' : 'maxCut'), n > 400 ? 3 : 99, Math.floor(n / 4))
  if (max < 1) return []
  const out: Out[] = []
  // on text, a cut has to make it read better, or it's shaving letters off a sentence that was fine
  const before = code ? 0 : ctx.score(t)
  for (let len = 1; len <= max; len++)
    for (let p = 0; p + len <= n; p++) {
      const s = t.slice(0, p) + t.slice(p + len)
      const strict = wellFormed(s)
      if (code && !strict) continue
      if (!code && ctx.score(s) < before + 0.05) continue
      out.push({ text: s, detail: `took out ${show(t.slice(p, p + len))} at ${p}`, promising: strict, cost: costOf(0.04, len, n) })
    }
  // the other way round: one bit (binary) or one digit (hex) lost, put back wherever it fits
  const bits = t.replace(/\s/g, '')
  if (code && /^[01]+$/.test(bits) && bits.length % 8 === 7)
    for (let p = 0; p <= bits.length; p++)
      for (const b of '01') out.push({ text: bits.slice(0, p) + b + bits.slice(p), detail: `put back a missing ${b} at ${p}`, promising: true, cost: costOf(0.04, 1, n) })
  if (code && max >= 2 && /^[0-9a-f]+$/i.test(bits) && /[a-f2-9]/i.test(bits) && bits.length % 2 === 1)
    for (let p = 0; p <= bits.length; p++)
      for (const h of '0123456789abcdef') out.push({ text: bits.slice(0, p) + h + bits.slice(p), detail: `put back a missing ${h} at ${p}`, promising: true, cost: costOf(0.05, 1, n) })
  return out
}

/** A label in front ("key:", "msg -", "Clue 3:"): the message is what follows it. */
function label(text: string, ctx: Ctx): Out[] {
  // only off something that doesn't read yet: on decoded text, "NEXT WEEK:" is part of the message
  if (ctx.score(text) >= 0.5) return []
  const m = text.match(/^\s*([\p{L}\p{N}_ ]{1,14}?)\s*(:|=|->|=>|>| - )\s*([\s\S]{6,})$/u)
  if (!m || /\s{2,}/.test(m[1])) return []
  // a label is cheap to drop and usually right: what follows gets its turn (heavy solvers included) early
  return [{ text: m[3].trim(), detail: `dropped ${JSON.stringify(m[1] + m[2])}`, cost: 0.02, promising: true }]
}

export const NOISE: Transform[] = [
  {
    id: 'label',
    label: 'Drop a label',
    group: 'Cleanup',
    kind: 'cipher',
    noRepeat: true,
    about: 'Something like "key:" or "msg -" in front: decode what follows it',
    run: label,
  },
  {
    id: 'strip',
    label: 'Drop stray characters',
    group: 'Cleanup',
    kind: 'cipher',
    noRepeat: true,
    about: 'Binary, Morse, digits, hex or Base64 with a few odd characters mixed in: keep the code, drop the rest',
    run: strip,
  },
  {
    id: 'trim',
    label: 'Cut junk at the ends',
    group: 'Cleanup',
    kind: 'cipher',
    noRepeat: true,
    heavy: true,
    about: 'Tries cutting a few characters off the start, the end or both',
    params: [{ key: 'maxTrim', label: 'Most characters cut', default: 8, min: 1, max: 40 }],
    run: trim,
  },
  {
    id: 'cut',
    label: 'Remove inserted junk',
    group: 'Cleanup',
    kind: 'cipher',
    noRepeat: true,
    heavy: true,
    about: 'Takes out one run of characters anywhere inside (codes from the start, text when digging deeper), or puts back a lost bit or hex digit',
    params: [
      { key: 'maxCut', label: 'Longest run taken out of text', default: 6, min: 0, max: 30 },
      { key: 'maxCutCode', label: 'Longest run taken out of a code', default: 6, min: 0, max: 30, hint: 'binary, hex, Base64…: only cuts that leave a well-formed code count' },
    ],
    run: cut,
  },
]
