// The workbench: your idea, done exactly. `apply` runs steps you type ("reverse | columnar ZEBRA | atbash") and shows
// the text after each one; `crib` drags a word you expect through the text and gives back the key it would need.
// Nothing here guesses on its own: it is for a person (or an AI) who has a hunch and wants it checked in a blink.
import { evidence } from './evidence'
import { pairRepeats } from './identify'
import { quads } from './mono'
import { lettersOf, rebuild } from './poly'
import { analyze, quadFitness } from './score'
import { defaults } from './settings'
import { latinIdx } from './text'
import { TRANSFORMS, type Ctx } from './transforms'

const AZ = 'abcdefghijklmnopqrstuvwxyz'
const SQUARE = 'abcdefghiklmnopqrstuvwxyz'
const mod = (a: number, m: number) => ((a % m) + m) % m
class Oops extends Error {}
const need = (ok: unknown, what: string): void => {
  if (!ok) throw new Oops(what)
}
const int = (s: string | undefined, what: string): number => {
  need(s !== undefined && /^-?\d+$/.test(s), `needs ${what}`)
  return Number(s)
}
const keyOf = (s: string | undefined, what = 'a key word'): number[] => {
  const k = /^\d+$/.test(s ?? '') ? [...s!].map(Number) : latinIdx(s ?? '')
  need(k.length, `needs ${what}`)
  return k
}
/** A keyword, then the letters it leaves out. */
const keyed = (word: string, letters = AZ) => [...new Set([...word.toLowerCase().replace(/j/g, letters.includes('j') ? 'j' : 'i').replace(/[^a-z0-9]/g, ''), ...letters])].filter((c) => letters.includes(c)).join('')
/** Changes the letters by `f(letter, how many letters came before)`, leaving case and everything else alone. */
const onLetters = (t: string, f: (c: number, i: number) => number) => {
  const l = lettersOf(t)
  return rebuild(t, l, l.c.map((c, i) => mod(f(c, i), 26)))
}
/** The order the columns are read in: "3142", "3 1 4 2" or a word (alphabetical). */
const orderOf = (args: string[]): number[] => {
  const nums = args.length > 1 && args.every((a) => /^\d+$/.test(a)) ? args.map(Number) : /^\d+$/.test(args[0] ?? '') ? [...args[0]].map(Number) : null
  const vals: (number | string)[] = nums ?? [...(args[0] ?? '').toLowerCase()]
  need(vals.length > 1, 'needs a key word or the column order')
  return vals.map((v, i) => ({ v, i })).sort((a, b) => (a.v < b.v ? -1 : a.v > b.v ? 1 : a.i - b.i)).map((x) => x.i)
}
const noSpace = (t: string) => [...t.replace(/\s/g, '')]
/** Playfair, Bifid and Polybius read off a 5×5 square (i and j share a cell). */
const square = (word: string | undefined) => (word && word !== '-' ? keyed(word, SQUARE) : SQUARE)

interface Step { usage: string; about: string; run: (t: string, args: string[], raw: string) => string }
export const STEPS: Record<string, Step> = {
  reverse: { usage: 'reverse', about: 'the text backwards', run: (t) => [...t].reverse().join('') },
  words: { usage: 'words', about: 'every word backwards', run: (t) => t.replace(/\S+/g, (w) => [...w].reverse().join('')) },
  caesar: { usage: 'caesar 3', about: 'letters back by 3', run: (t, a) => { const k = int(a[0], 'a shift'); return onLetters(t, (c) => c - k) } },
  atbash: { usage: 'atbash', about: 'a↔z', run: (t) => onLetters(t, (c) => 25 - c) },
  affine: { usage: 'affine 5 8', about: 'undoes c = 5p + 8', run: (t, a) => { const m = int(a[0], 'two numbers'); const b = int(a[1], 'two numbers'); const inv = [...Array(26).keys()].find((x) => mod(x * m, 26) === 1); need(inv !== undefined, `${m} has no inverse mod 26`); return onLetters(t, (c) => inv! * (c - b)) } },
  vigenere: { usage: 'vigenere LEMON', about: 'key letters or digits taken off, spaces skipped', run: (t, a) => { const k = keyOf(a[0]); return onLetters(t, (c, i) => c - k[i % k.length]) } },
  variant: { usage: 'variant LEMON', about: 'key added instead (variant Beaufort)', run: (t, a) => { const k = keyOf(a[0]); return onLetters(t, (c, i) => c + k[i % k.length]) } },
  beaufort: { usage: 'beaufort LEMON', about: 'key minus letter', run: (t, a) => { const k = keyOf(a[0]); return onLetters(t, (c, i) => k[i % k.length] - c) } },
  autokey: { usage: 'autokey LEMON', about: 'the message continues the key', run: (t, a) => { const k = [...keyOf(a[0])]; return onLetters(t, (c, i) => { const p = mod(c - k[i], 26); k.push(p); return p }) } },
  quagmire: { usage: 'quagmire KRYPTOS PALIMPSEST', about: 'Vigenère on a keyed alphabet (Kryptos)', run: (t, a) => { const al = keyed(a[0] ?? ''); const k = [...(a[1] ?? '').toLowerCase()].map((c) => al.indexOf(c)).filter((x) => x >= 0); need(k.length, 'needs the alphabet word and the key'); return onLetters(t, (c, i) => AZ.indexOf(al[mod(al.indexOf(AZ[c]) - k[i % k.length], 26)])) } },
  keyword: { usage: 'keyword ZEBRA', about: 'alphabet written from a keyword', run: (t, a) => { const al = keyed(a[0] ?? ''); return onLetters(t, (c) => al.indexOf(AZ[c])) } },
  sub: {
    usage: 'sub XQZ=the', about: 'X→t, Q→h, Z→e; what you leave out stays as dots', run: (t, a, raw) => {
      const map = new Map<string, string>()
      for (const pair of raw.split(/\s+/)) { const at = pair.indexOf('=', 1); need(at > 0, 'needs pairs like XQZ=the'); const from = [...pair.slice(0, at)]; const to = [...pair.slice(at + 1)]; need(from.length === to.length, `"${pair}" has ${from.length} on one side and ${to.length} on the other`); from.forEach((f, i) => map.set(/[a-z]/i.test(f) ? f.toUpperCase() : f, to[i])) }
      void a
      return [...t].map((c) => (/\s/.test(c) ? c : (map.get(/[a-z]/i.test(c) ? c.toUpperCase() : c) ?? (/[.,!?'"]/.test(c) ? c : '·')))).join('')
    },
  },
  columnar: { usage: 'columnar ZEBRA', about: 'read off by columns in key order (or 3 1 2)', run: (t, a) => { const o = orderOf(a); const c = noSpace(t); const n = o.length; const rows = Math.ceil(c.length / n); const full = c.length % n || n; const cols: string[][] = []; let at = 0; for (const col of o) { const len = col < full ? rows : rows - 1; cols[col] = c.slice(at, at + len); at += len } return Array.from({ length: rows }, (_, r) => cols.map((x) => x[r] ?? '').join('')).join('') } },
  rail: { usage: 'rail 3', about: 'rail fence with 3 rails', run: (t, a) => { const n = int(a[0], 'the number of rails'); need(n > 1, 'needs two rails or more'); const c = noSpace(t); const p = 2 * n - 2; const row = c.map((_, i) => Math.min(i % p, p - (i % p))); const out: string[] = []; let at = 0; for (let r = 0; r < n; r++) row.forEach((x, i) => x === r && (out[i] = c[at++])); return out.join('') } },
  grid: { usage: 'grid 7', about: 'written in rows of 7, read down the columns', run: (t, a) => { const w = int(a[0], 'the row width'); need(w > 0, 'needs a width'); const c = noSpace(t); return Array.from({ length: w }, (_, k) => c.filter((_, i) => i % w === k).join('')).join('') } },
  skip: { usage: 'skip 5', about: 'every 5th character, round and round (-5: from the end)', run: (t, a) => { const k = int(a[0], 'a step'); need(k, 'needs a step'); const c = k < 0 ? noSpace(t).reverse() : noSpace(t); const n = c.length; const s = Math.abs(k); const out: string[] = []; const used = new Uint8Array(n); for (let i = 0, start = 0; out.length < n; i = (i + s) % n) { if (used[i]) { while (used[start]) start++; i = start } used[i] = 1; out.push(c[i]) } return out.join('') } },
  walk: { usage: 'walk 9 1 2', about: 'line by line grid, read in blocks of 9 rows going 1 down 2 right (Zodiac)', run: (t, a) => { const rows = int(a[0], 'rows, down, right'); const dr = int(a[1], 'rows, down, right'); const dc = int(a[2], 'rows, down, right'); const lines = t.trim().split(/\r?\n/).map((l) => noSpace(l)); const w = lines[0].length; need(lines.length > 1 && lines.slice(0, -1).every((l) => l.length === w), 'needs lines of one length'); const out: string[] = []; for (let b = 0; b < lines.length; b += rows) { const block = lines.slice(b, b + rows); if (block.length < rows || block.some((l) => l.length !== w)) { out.push(block.map((l) => l.join('')).join('')); continue } const used = new Set<number>(); let s = ''; for (let start = 0; start < w; start++) for (let r = 0, c = start; !used.has(r * w + c); r = (r + dr) % rows, c = mod(c + dc, w)) used.add(r * w + c), (s += block[r][c]); need(used.size === rows * w, 'that walk misses some cells'); out.push(s) } return out.join('\n') } },
  every: { usage: 'every 3 2', about: 'only every 3rd character, from the 2nd', run: (t, a) => { const n = int(a[0], 'how many'); const s = a[1] ? int(a[1], 'a start') : 1; need(n > 0, 'needs a number'); return noSpace(t).filter((_, i) => i >= s - 1 && (i - s + 1) % n === 0).join('') } },
  first: { usage: 'first', about: 'first letter of every word (first 2: the second)', run: (t, a) => (t.match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => [...w][a[0] ? int(a[0], 'a place') - 1 : 0] ?? '').join('') },
  lines: { usage: 'lines', about: 'first letter of every line', run: (t) => t.split(/\r?\n/).map((l) => l.trim()[0] ?? '').join('') },
  group: { usage: 'group 5', about: 'cut into groups of 5', run: (t, a) => { const n = int(a[0], 'a size'); need(n > 0, 'needs a size'); return noSpace(t).join('').replace(new RegExp(`(.{${n}})(?=.)`, 'gsu'), '$1 ') } },
  pairs: { usage: 'pairs', about: 'every two characters become one letter (coordinates → a substitution)', run: (t) => { const c = noSpace(t); const seen = new Map<string, string>(); const out: string[] = []; for (let i = 0; i + 1 < c.length; i += 2) { const k = c[i] + c[i + 1]; if (!seen.has(k)) seen.set(k, seen.size < 26 ? AZ[seen.size].toUpperCase() : seen.size < 52 ? AZ[seen.size - 26] : String.fromCodePoint(0x3b1 + seen.size - 52)); out.push(seen.get(k)!) } return out.join('') } },
  polybius: { usage: 'polybius KEY', about: 'number pairs 11–55 read off the square (no key: plain)', run: (t, a) => { const sq = square(a[0]); return (t.replace(/\s/g, '').match(/[1-5]{2}/g) ?? []).map((p) => sq[(Number(p[0]) - 1) * 5 + Number(p[1]) - 1]).join('') } },
  playfair: { usage: 'playfair KEY', about: '5×5 square, letter pairs', run: (t, a) => { const sq = square(a[0]); const c = [...t.toLowerCase().replace(/j/g, 'i').replace(/[^a-z]/g, '')].map((x) => sq.indexOf(x)); need(c.length % 2 === 0, 'needs an even number of letters'); let out = ''; for (let i = 0; i < c.length; i += 2) { const [r1, c1, r2, c2] = [Math.floor(c[i] / 5), c[i] % 5, Math.floor(c[i + 1] / 5), c[i + 1] % 5]; out += r1 === r2 ? sq[r1 * 5 + mod(c1 - 1, 5)] + sq[r2 * 5 + mod(c2 - 1, 5)] : c1 === c2 ? sq[mod(r1 - 1, 5) * 5 + c1] + sq[mod(r2 - 1, 5) * 5 + c2] : sq[r1 * 5 + c2] + sq[r2 * 5 + c1] } return out } },
  bifid: { usage: 'bifid KEY 7', about: '5×5 square, rows and columns mixed in blocks of 7 (0: all at once)', run: (t, a) => { const sq = square(a[0]); const c = [...t.toLowerCase().replace(/j/g, 'i').replace(/[^a-z]/g, '')].map((x) => sq.indexOf(x)); const p = a[1] ? int(a[1], 'a period') || c.length : c.length; let out = ''; for (let i = 0; i < c.length; i += p) { const b = c.slice(i, i + p).flatMap((x) => [Math.floor(x / 5), x % 5]); const h = b.length / 2; for (let k = 0; k < h; k++) out += sq[b[k] * 5 + b[h + k]] } return out } },
  adfgvx: { usage: 'adfgvx SQUARE KEY', about: 'columns put back by KEY, then pairs read off the square', run: (t, a) => { need(a.length >= 2, 'needs the square word and the column key'); const c = t.toUpperCase().replace(/\s/g, ''); const six = /V/.test(c); const heads = six ? 'ADFGVX' : 'ADFGX'; need([...c].every((x) => heads.includes(x)), `works on the letters ${heads}`); const sq = keyed(a[0], six ? AZ + '0123456789' : SQUARE); const s = STEPS.columnar.run(c, [a[1]], a[1]); return (s.match(/../g) ?? []).map((p) => sq[heads.indexOf(p[0]) * heads.length + heads.indexOf(p[1])] ?? '?').join('') } },
  book: { usage: 'book <text>', about: 'number N → first letter of word N of the text', run: (t, _a, raw) => { const w = raw.match(/[\p{L}\p{N}'’]+/gu) ?? []; need(w.length > 1, 'needs the book text after it'); return (t.match(/\d+/g) ?? []).map((n) => w[Number(n) - 1]?.[0] ?? '?').join('') } },
  xor: { usage: 'xor key', about: 'hex in; key as text or 0x1f', run: (t, _a, raw) => { const hex = t.replace(/0x|\\x|\s/g, ''); need(/^([0-9a-f]{2})+$/i.test(hex), 'needs hex to work on'); need(raw, 'needs a key'); const k = /^0x([0-9a-f]{2})+$/i.test(raw) ? raw.slice(2).match(/../g)!.map((x) => parseInt(x, 16)) : [...new TextEncoder().encode(raw)]; return new TextDecoder().decode(Uint8Array.from(hex.match(/../g)!, (x, i) => parseInt(x, 16) ^ k[i % k.length])) } },
  only: { usage: 'only A-Z', about: 'keep only these characters', run: (t, _a, raw) => { need(raw, 'needs a set like A-Z'); return (t.match(new RegExp(`[${raw.replace(/[\]\\^]/g, '\\$&')}]`, 'gu')) ?? []).join('') } },
  drop: { usage: 'drop X', about: 'throw these characters away', run: (t, _a, raw) => { need(raw, 'needs the characters'); return [...t].filter((c) => !raw.includes(c)).join('') } },
  cut: { usage: 'cut 1 40', about: 'characters 1 to 40', run: (t, a) => [...t].slice(int(a[0], 'from') - 1, a[1] ? int(a[1], 'to') : undefined).join('') },
}

export interface Done {
  step: string
  text: string
  /** how much it reads like a language, 0..1 */
  score: number
  lang: string | null
  /** decades of proof as language (evidence.ts) */
  proof: number
  /** neighbours that come back, against chance: rises when an order comes right, even under a substitution */
  pairs?: { repeats: number; chance: number }
  /** the step picked its own key: which, and the next best */
  picked?: string
  others?: { text: string; detail?: string }[]
}

function measure(step: string, text: string): Done {
  const a = analyze(text, 'auto')
  const c = noSpace(text)
  const at = new Map<string, number>()
  const ids = c.map((x) => at.get(x) ?? (at.set(x, at.size), at.size - 1))
  return { step, text, score: a.score, lang: a.lang, proof: evidence(text, a.lang), pairs: c.length >= 40 && c.length < 5000 ? pairRepeats(ids) : undefined }
}

/** The engine's own module by id or label ("base64", "morse", "Rail fence"): it finds its own key. */
function engineStep(name: string, text: string, ms: number): Omit<Done, 'step' | 'score' | 'lang' | 'proof'> | null {
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  const t = TRANSFORMS.find((x) => flat(x.id) === flat(name)) ?? TRANSFORMS.find((x) => flat(x.label) === flat(name)) ?? TRANSFORMS.find((x) => name.length >= 4 && flat(x.label).startsWith(flat(name)))
  if (!t) return null
  const mine = defaults().modules[t.id] as Record<string, number> | undefined
  const ctx: Ctx = { score: (s) => analyze(s, 'auto').score, deep: true, num: (k) => (t.id === 'playfair' && k === 'restartsDeep' ? 200 : mine?.[k]) ?? t.params?.find((p) => p.key === k)?.default ?? 1, depth: 0, clean: true, msLeft: ms }
  const outs = t.run(text, ctx).map((o) => ({ o, s: ctx.score(o.text) + 0.004 * evidence(o.text, 'en') })).sort((a, b) => b.s - a.s)
  need(outs.length, `${t.label} finds nothing here`)
  return { text: outs[0].o.text, picked: `${t.label}${outs[0].o.detail ? `: ${outs[0].o.detail}` : ''}`, others: outs.slice(1, 6).map(({ o }) => ({ text: o.text, detail: o.detail })) }
}

const ALIAS: Record<string, string> = { rot: 'caesar', shift: 'caesar', vig: 'vigenere', gronsfeld: 'vigenere', columns: 'columnar', railfence: 'rail', scytale: 'grid', acrostic: 'first', substitute: 'sub', substitution: 'sub', take: 'every', nth: 'every', kryptos: 'quagmire', pair: 'pairs', reversed: 'reverse', backwards: 'reverse', slice: 'cut', remove: 'drop', keep: 'only' }

/** "?" in place of a number: every value is tried, and the one that reads best is taken (or, while nothing reads yet,
 *  the one where the most pairs come back: an order can be right under a substitution). */
function sweep(name: string, args: string[], text: string): Omit<Done, 'step' | 'score' | 'lang' | 'proof'> {
  const holes = args.flatMap((a, i) => (a === '?' ? [i] : []))
  need(holes.length <= 3, 'takes three ? at most')
  const n = noSpace(text).length
  const top = Math.min(holes.length === 1 ? 200 : holes.length === 2 ? 40 : 18, Math.max(2, n - 1))
  const seen = new Set<string>()
  const all: { text: string; detail: string; s: number; p: number }[] = []
  const go = (k: number, a: string[]) => {
    if (k === holes.length) {
      let t: string
      try {
        t = STEPS[name].run(text, a, a.join(' '))
      } catch {
        return
      }
      if (!t || seen.has(t)) return
      seen.add(t)
      const at = new Map<string, number>()
      const p = pairRepeats(noSpace(t).slice(0, 2000).map((x) => at.get(x) ?? (at.set(x, at.size), at.size - 1)))
      return void all.push({ text: t, detail: `${name} ${a.join(' ')}`, s: 0, p: (p.repeats - p.chance) / Math.sqrt(p.chance + 1) })
    }
    for (let v = 1; v <= top; v++) go(k + 1, a.map((x, i) => (i === holes[k] ? String(v) : x)))
  }
  go(0, args)
  need(all.length, 'fits no number')
  for (const x of all) x.s = quadFitness(x.text, 'en')
  const reads = [...all].sort((a, b) => b.s - a.s).slice(0, 30).map((x) => ({ ...x, a: analyze(x.text, 'auto').score })).sort((a, b) => b.a - a.a)
  const list = reads[0].a >= 0.3 ? reads : [...all].sort((a, b) => b.p - a.p)
  return { text: list[0].text, picked: `best of ${all.length}: ${list[0].detail}`, others: list.slice(1, 5).map(({ text: t, detail }) => ({ text: t, detail })) }
}

/** Runs steps separated by "|" or new lines. Stops at the first one that can't run and says why. */
export function apply(input: string, steps: string, ms = 3000): { done: Done[]; error?: string } {
  const done: Done[] = []
  let text = input
  for (const line of steps.split(/\s*(?:\||\n|→)\s*/).map((s) => s.trim()).filter(Boolean)) {
    const [word, ...args] = line.split(/\s+/)
    const raw = line.slice(word.length).trim()
    const name = word.toLowerCase().replace(/[^a-z0-9]/g, '')
    try {
      // "rot13" is a caesar 13; a step of ours without its key goes to the engine, which finds one
      const rot = name.match(/^rot(\d+)$/)
      const own = STEPS[name] ?? STEPS[ALIAS[name]]
      const wantsKey = !!own && /\s/.test(own.usage) && !args.length && !['first', 'polybius'].includes(name)
      let d: Done
      if (rot && rot[1] !== '47') d = measure(line, STEPS.caesar.run(text, [rot[1]], rot[1]))
      else if (own && args.includes('?')) {
        const e = sweep(STEPS[name] ? name : ALIAS[name], args, text)
        d = { ...measure(line, e.text), picked: e.picked, others: e.others }
      } else if (own && !wantsKey) d = measure(line, own.run(text, args, raw))
      else {
        const e = engineStep(ENGINE[name] ?? name, text, ms) ?? engineStep(line, text, ms)
        if (!e) throw new Oops(own ? `needs more: ${own.usage}` : `unknown step. Known: ${Object.keys(STEPS).join(', ')}, or any module by name (base64, morse, hex…)`)
        d = { ...measure(line, e.text), picked: e.picked, others: e.others }
      }
      text = d.text
      done.push(d)
    } catch (e) {
      if (e instanceof Oops) return { done, error: `${line}: ${e.message}` }
      return { done, error: `${line}: ${e instanceof Error ? e.message : String(e)}` }
    }
  }
  return { done }
}
const ENGINE: Record<string, string> = { rail: 'railFence', sub: 'substitution', grid: 'route', columns: 'columnar', polybius: 'squares' }

export interface Drag {
  /** which cipher, in words */
  how: string
  /** where the word would start, from 1 */
  at: number
  /** the key letters it gives */
  key: string
  period?: number
  /** the message as far as that key goes, dots where it doesn't */
  text: string
  /** decades better than chance */
  worth: number
}

/** Puts `word` at every place under every simple keyed cipher. A right guess gives away the key: letters that repeat,
 *  spell something, or make sense of the rest of the message. */
export function crib(input: string, word: string, alphabet = '', keep = 8): Drag[] {
  const w = latinIdx(word)
  const hex = input.replace(/0x|\\x|\s/g, '')
  if (/^([0-9a-f]{2}){4,}$/i.test(hex) && word.length >= 3) return cribXor(hex, word, keep)
  const l = lettersOf(input)
  const n = l.c.length
  if (w.length < 3 || w.length > n) return []
  const al = keyed(alphabet)
  const to = Int32Array.from({ length: 26 }, (_, i) => al.indexOf(AZ[i]))
  const c = Int32Array.from(l.c, (x) => to[x])
  const from = Int32Array.from(al, (x) => AZ.indexOf(x))
  const p0 = w.map((x) => to[x])
  const Q = quads()
  const out: Drag[] = []
  const most = Math.min(20, Math.floor(n / 2))
  const on = alphabet ? ` on the ${alphabet.toUpperCase()} alphabet` : ''
  const ways: [string, (c: number, p: number) => number, (c: number, k: number) => number][] = [
    [`Vigenère${on}`, (x, p) => mod(x - p, 26), (x, k) => mod(x - k, 26)],
    [`Beaufort${on}`, (x, p) => mod(x + p, 26), (x, k) => mod(k - x, 26)],
    [`Variant Beaufort${on}`, (x, p) => mod(p - x, 26), (x, k) => mod(x + k, 26)],
  ]
  const tests = Math.log10(ways.length * (n - w.length + 1) * most)
  const plain = new Int32Array(n)
  // a hundred letters around the word say enough; the whole text is only written out at the end
  const SPAN = 100
  let lo = 0
  let hi = n
  for (const [how, keyAt, read] of ways)
    for (let at = 0; at + w.length <= n; at++) {
      const frag = p0.map((p, i) => keyAt(c[at + i], p))
      lo = Math.max(0, Math.min(n - SPAN, at - SPAN / 2))
      hi = Math.min(n, lo + SPAN)
      for (let period = 1; period <= most; period++) {
        const key = new Int32Array(period).fill(-1)
        let agree = 0
        let clash = false
        for (let i = 0; i < frag.length && !clash; i++) {
          const j = (at + i) % period
          if (key[j] < 0) key[j] = frag[i]
          else if (key[j] === frag[i]) agree++
          else clash = true
        }
        if (clash) continue
        // up to two key letters the word doesn't reach: every pair is tried against the rest of the text
        const open = [...key.keys()].filter((j) => key[j] < 0)
        const fit = (k: ArrayLike<number>, a = lo, b = hi) => {
          let sum = 0
          let m = 0
          for (let i = a; i < b; i++) plain[i] = k[i % period] < 0 ? -1 : from[read(c[i], k[i % period])]
          for (let i = a; i + 3 < b; i++) {
            if (plain[i] < 0 || plain[i + 1] < 0 || plain[i + 2] < 0 || plain[i + 3] < 0 || (i >= at && i + 3 < at + w.length)) continue
            sum += Q[((plain[i] * 26 + plain[i + 1]) * 26 + plain[i + 2]) * 26 + plain[i + 3]]
            m++
          }
          return { sum, m }
        }
        let filled = 0
        if (open.length && open.length <= 2 && n >= 3 * period && (open.length === 1 || agree > 0 || n <= 120) && period <= most) {
          let top = -Infinity
          let pick = [0, 0]
          for (let a = 0; a < 26; a++)
            for (let b = 0; b < (open.length === 2 ? 26 : 1); b++) {
              key[open[0]] = a
              if (open.length === 2) key[open[1]] = b
              const { sum } = fit(key)
              if (sum > top) (top = sum), (pick = [a, b])
            }
          key[open[0]] = pick[0]
          if (open.length === 2) key[open[1]] = pick[1]
          filled = open.length
        }
        const { sum, m } = fit(key)
        // decades over random letters (a run of four is one in 26⁴); each letter sits in four runs
        const worth = agree * 1.415 + (sum + 5.66 * m) / 4 - filled * 1.415 - tests - 0.1 * period
        if (worth < -3) continue
        const name = [...key].map((k) => (k < 0 ? '·' : al[k])).join('')
        fit(key, 0, n)
        out.push({ how, at: at + 1, key: name.toUpperCase(), period, text: rebuildDots(input, l.at, plain), worth })
      }
    }
  return shortList(out, keep)
}

function rebuildDots(input: string, at: number[], plain: ArrayLike<number>): string {
  const chars = [...input]
  at.forEach((pos, i) => (chars[pos] = plain[i] < 0 ? '·' : AZ[plain[i]]))
  return chars.join('')
}

/** The same against bytes: "flag{" under a repeating XOR key. */
function cribXor(hex: string, word: string, keep: number): Drag[] {
  const b = hex.match(/../g)!.map((x) => parseInt(x, 16))
  const w = [...new TextEncoder().encode(word)]
  const out: Drag[] = []
  for (let at = 0; at + w.length <= b.length; at++)
    for (let period = 1; period <= Math.min(24, b.length); period++) {
      const key = new Array<number>(period).fill(-1)
      let agree = 0
      let clash = false
      w.forEach((x, i) => {
        const j = (at + i) % period
        const k = b[at + i] ^ x
        if (key[j] < 0) key[j] = k
        else if (key[j] === k) agree++
        else clash = true
      })
      if (clash) continue
      let good = 0
      let bad = 0
      const text = b.map((x, i) => {
        const k = key[i % period]
        if (k < 0) return '·'
        const p = x ^ k
        const ok = (p >= 32 && p < 127) || p === 10
        if (i < at || i >= at + w.length) ok ? (good += /[a-z0-9 _]/i.test(String.fromCharCode(p)) ? 1 : 0.2) : bad++
        return ok ? String.fromCharCode(p) : '□'
      }).join('')
      const typed = key.filter((k) => k >= 32 && k < 127).length
      const worth = agree * 2.4 + good * 0.35 - bad * 2 + typed * 0.2 - Math.log10(b.length * 24) - 0.1 * period
      if (worth > 0) out.push({ how: 'XOR', at: at + 1, period, key: key.every((k) => k < 0 || (k >= 32 && k < 127)) ? key.map((k) => (k < 0 ? '·' : String.fromCharCode(k))).join('') : `0x${key.map((k) => (k < 0 ? '··' : k.toString(16).padStart(2, '0'))).join('')}`, text, worth })
    }
  return shortList(out, keep)
}

/** The best, and only the others that come near it. */
function shortList(all: Drag[], keep: number): Drag[] {
  const seen = new Set<string>()
  all.sort((a, b) => b.worth - a.worth)
  return all.filter((d) => d.worth > all[0].worth - Math.max(3, 0.4 * all[0].worth) && !seen.has(d.text) && seen.add(d.text)).slice(0, keep)
}
