// Simple ciphers piled on top of each other, solved as the one cipher they are.
// Caesar, Atbash and ROT47 all swap character for character, so any pile of them is a single swap too, and a very
// small family of them: every pile of Caesars and Atbashes is one of 52 letter maps (Atbash → Caesar 17 → Atbash is
// just a Caesar), so "Caesar → Atbash → ROT47 → Atbash → Caesar" is one of 52 × 52. Walking those chains step by
// step can't work: after the first right step the text still looks like junk, nothing says to go on. Trying every
// pile at once takes a millisecond, and the answer comes back as the shortest chain that does it.
//
// Reversing the text commutes with all of this, so "reversed" stays a step of its own in front.
import { clues } from './clues'
import { evidence } from './evidence'
import { quads } from './mono'
import { wellFormed } from './noise'
import type { Ctx, Out, Transform } from './transforms'

const LO = 33
const N = 94 // printable ASCII without the space
const isUp = (c: number) => c >= 65 && c <= 90
const isLow = (c: number) => c >= 97 && c <= 122

interface Part { id: string; label: string; detail?: string }
interface LetterMap { map: Uint8Array; parts: Part[] }
/** The 52 maps that piles of Caesar and Atbash make, simplest first. Index = character − 33, values too. */
const LETTERS: LetterMap[] = []
for (const mirror of [false, true])
  for (let k = 0; k < 26; k++) {
    const map = new Uint8Array(N)
    for (let i = 0; i < N; i++) {
      const c = i + LO
      const base = isUp(c) ? 65 : isLow(c) ? 97 : 0
      map[i] = base ? (((mirror ? 25 - (c - base) : c - base) - k + 26) % 26) + base - LO : i
    }
    const parts: Part[] = []
    if (mirror) parts.push({ id: 'atbash', label: 'Atbash' })
    if (k) parts.push({ id: 'caesar', label: 'Caesar', detail: `shift ${k}` })
    LETTERS.push({ map, parts })
  }
LETTERS.sort((a, b) => a.parts.length - b.parts.length)

const asciiPart = (k: number): Part => (k === 47 ? { id: 'rot47', label: 'ROT47' } : { id: 'ascii', label: 'ASCII shift', detail: `by ${k}` })

/** What each printable character costs where it stands: 0 = fine there. Inside a word only letters are free. */
const At = { Inside: 0, First: 1, Last: 2, Alone: 3 } as const
const COST = new Float32Array(N * 4)
for (let i = 0; i < N; i++) {
  const ch = String.fromCharCode(i + LO)
  const letter = /[a-z]/i.test(ch)
  const digit = /\d/.test(ch)
  COST[i * 4 + At.Inside] = letter ? 0 : digit ? 1.5 : /['-]/.test(ch) ? 0.7 : 3
  COST[i * 4 + At.First] = letter ? 0 : digit ? 1 : /["'(]/.test(ch) ? 1 : 3
  COST[i * 4 + At.Last] = letter ? 0 : digit ? 1 : /[.,!?]/.test(ch) ? 0.2 : /[;:"')]/.test(ch) ? 1 : 3
  COST[i * 4 + At.Alone] = letter ? (/[aiAI]/.test(ch) ? 0 : 1.5) : digit ? 0.7 : /[-&]/.test(ch) ? 1 : 3
}

function stack(text: string, ctx: Ctx): Out[] {
  // an ASCII shift leaves digits and symbols where letters were. Clean words of letters are a Caesar or an Atbash
  // at most, and those have their own quick steps; a well-formed code is the decoders' business
  // ("?e telep": a mark in front of a word is a letter too, or the text is turned round. Worth one try)
  // (and with time to spare, the input whatever it looks like: ROT47 twice can bring back clean letters)
  const odd = clues(text).oddInWords > 0 || (ctx.deep && !ctx.depth) || (!ctx.depth && /(?:^|\s)[.,!?;:][a-z]/i.test(text))
  if ((ctx.depth ?? 0) > 2 || !odd || wellFormed(text)) return []
  const chars = [...text]
  // characters as 0–93, and where each stands in its word; anything else (spaces, é, Cyrillic) stays as it is
  const pos: number[] = []
  const sym: number[] = []
  const at: number[] = []
  const inRange = (i: number) => i >= 0 && i < chars.length && chars[i].length === 1 && chars[i] > ' ' && chars[i] <= '~'
  let spaces = 0
  for (let i = 0; i < chars.length; i++) {
    if (!inRange(i)) {
      spaces++
      continue
    }
    pos.push(i)
    sym.push(chars[i].charCodeAt(0) - LO)
    at.push(inRange(i - 1) ? (inRange(i + 1) ? At.Inside : At.Last) : inRange(i + 1) ? At.First : At.Alone)
  }
  const n = sym.length
  if (n < 5 || n < 0.8 * (chars.length - spaces) || (spaces === 0 && n > 60)) return []
  // the first 200 characters settle the key; different symbols are mapped once each
  const m = Math.min(n, 200)
  const used = [...new Set(sym.slice(0, m))]
  const slot = new Uint8Array(N)
  used.forEach((s, j) => (slot[s] = j))
  const seq = Uint8Array.from(sym.slice(0, m), (s) => slot[s])
  const where = Uint8Array.from(at.slice(0, m))
  // two or three symbols are a code (0/1, dots and dashes), not writing
  if (used.length < 4) return []
  const q = quads()

  interface Hit { fit: number; first: number; shifts: number[]; mid: number; last: number }
  // one seat per text: dozens of piles spell the same one, and they would crowd the next best text out
  const hits = new Map<number, Hit>()
  const KEEP = 24
  const weight = (h: Hit) => LETTERS[h.first].parts.length + LETTERS[h.mid].parts.length + LETTERS[h.last].parts.length + h.shifts.length + (h.shifts[0] === 47 ? 0 : 0.5)
  let bar = -Infinity
  const cur = new Uint8Array(used.length)
  const letter = new Int8Array(used.length)
  const inWord = Uint8Array.from(where, (w, i) => (w === At.Inside || w === At.Last ? (i ? 1 : 0) : 0))
  // `cur` is the text after everything but the last letter map: which characters are letters, and their case, no
  // longer change, so a pile that leaves symbols inside words is thrown out here, before its 52 endings
  const endings = (first: number, shifts: number[], mid: number) => {
    let cost = 0
    const most = 0.35 * m + 3
    for (let i = 0; i < m && cost <= most; i++) {
      const c = cur[seq[i]]
      cost += COST[c * 4 + where[i]]
      // a capital right after a small letter
      if (inWord[i] && c < 58 && c >= 32) {
        const b = cur[seq[i - 1]]
        if (b >= 64 && b < 90) cost += 1.2
      }
      // or a small letter after two capitals: "MOTHERl"
      if (inWord[i] && c < 90 && c >= 64 && inWord[i - 1]) {
        const b = cur[seq[i - 1]]
        const a = cur[seq[i - 2]]
        if (b < 58 && b >= 32 && a < 58 && a >= 32) cost += 1.2
      }
    }
    if (cost > most) return
    for (let last = 0; last < LETTERS.length; last++) {
      const map = LETTERS[last].map
      for (let j = 0; j < used.length; j++) {
        const c = map[cur[j]] + LO
        letter[j] = isUp(c) ? c - 65 : isLow(c) ? c - 97 : -1
      }
      let fit = -cost
      let gram = 0
      let len = 0
      for (let i = 0; i < m; i++) {
        const l = letter[seq[i]]
        if (l < 0) continue
        gram = (gram % 17576) * 26 + l
        // a quadgram of junk is about −6.4: anything above that is a gain
        if (++len >= 4) fit += Math.max(-1, q[gram] + 5.6)
      }
      if (fit <= bar) continue
      // what every symbol became, as one number
      let spells = 0
      for (let j = 0; j < used.length; j++) spells = (spells * 97 + map[cur[j]]) % 9007199254739
      const h: Hit = { fit, first, shifts, mid, last }
      const had = hits.get(spells)
      if (had && weight(had) <= weight(h)) continue
      hits.set(spells, h)
      if (hits.size >= KEEP * 4) {
        const top = [...hits].sort((x, y) => y[1].fit - x[1].fit).slice(0, KEEP)
        hits.clear()
        for (const [k, v] of top) hits.set(k, v)
        bar = top[KEEP - 1][1].fit
      }
    }
  }
  const all = ctx.num('anyShift') > 0
  for (let first = 0; first < LETTERS.length; first++) {
    const a = LETTERS[first].map
    for (let k = 1; k < N; k++) {
      if (k !== 47 && !all) continue
      for (let j = 0; j < used.length; j++) cur[j] = (a[used[j]] + N - k) % N
      endings(first, [k], 0)
    }
    // ROT47 twice with something in between
    for (let mid = 1; mid < LETTERS.length; mid++) {
      const b = LETTERS[mid].map
      for (let j = 0; j < used.length; j++) cur[j] = (b[(a[used[j]] + 47) % N] + 47) % N
      endings(first, [47, 47], mid)
    }
  }
  const best = [...hits.values()].sort((x, y) => y.fit - x.fit).slice(0, KEEP)

  // several piles can spell the same text (a symbol the message never uses doesn't matter): the shortest names it
  const byText = new Map<string, { parts: Part[]; keys: number }>()
  for (const h of best) {
    const parts = [...LETTERS[h.first].parts, asciiPart(h.shifts[0])]
    if (h.shifts.length > 1) parts.push(...LETTERS[h.mid].parts, asciiPart(h.shifts[1]))
    parts.push(...LETTERS[h.last].parts)
    const out = [...chars]
    pos.forEach((p, i) => {
      let c = LETTERS[h.first].map[sym[i]]
      c = (c + N - h.shifts[0]) % N
      if (h.shifts.length > 1) c = (LETTERS[h.mid].map[c] + N - h.shifts[1]) % N
      out[p] = String.fromCharCode(LETTERS[h.last].map[c] + LO)
    })
    const t = out.join('')
    // how many piles are at most this long: a Caesar brings 26, an Atbash 2, a shift other than 47 all 93
    const keys = parts.reduce((s, x) => s + (x.id === 'caesar' ? 1.4 : x.id === 'atbash' ? 0.3 : x.id === 'ascii' ? 2 : 0), 0.3)
    const had = byText.get(t)
    if (!had || keys < had.keys) byText.set(t, { parts, keys })
  }
  return [...byText]
    .map(([t, v]) => ({ t, ...v, s: ctx.score(t) }))
    .sort((x, y) => y.s + 0.01 * (evidence(y.t, 'en') - y.keys) - (x.s + 0.01 * (evidence(x.t, 'en') - x.keys)))
    .slice(0, 3)
    // a ROT47 on its own has its own quick step
    .filter((x) => x.s > 0.15 && x.parts.length > 1 || x.parts[0]?.id === 'ascii')
    .map((x) => ({ text: x.t, steps: x.parts, freedom: x.keys / 1.4, keys: x.keys }))
}

export const STACK: Transform[] = [
  {
    id: 'stack', label: 'Stacked simple ciphers', group: 'Ciphers', kind: 'cipher', noRepeat: true, run: stack,
    about: 'Any pile of Caesar, Atbash and ROT47 (or another ASCII shift), tried all at once as the one swap it is',
    params: [{ key: 'anyShift', label: 'Every ASCII shift, not only 47', default: 1, min: 0, max: 1 }],
  },
]
