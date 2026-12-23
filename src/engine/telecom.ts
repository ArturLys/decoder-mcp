// Keypads and signals: Morse from any two symbols (or from letter case), phone keypads (multi-tap,
// digit + position, T9), tap code, Polybius squares, the NATO alphabet and DTMF tones.
import { dictionaryWords } from './score'
import { dictSet } from './text'
import type { Ctx, Out, Transform } from './transforms'

const MORSE: Record<string, string> = {
  '.-': 'a', '-...': 'b', '-.-.': 'c', '-..': 'd', '.': 'e', '..-.': 'f', '--.': 'g', '....': 'h',
  '..': 'i', '.---': 'j', '-.-': 'k', '.-..': 'l', '--': 'm', '-.': 'n', '---': 'o', '.--.': 'p',
  '--.-': 'q', '.-.': 'r', '...': 's', '-': 't', '..-': 'u', '...-': 'v', '.--': 'w', '-..-': 'x',
  '-.--': 'y', '--..': 'z', '-----': '0', '.----': '1', '..---': '2', '...--': '3', '....-': '4',
  '.....': '5', '-....': '6', '--...': '7', '---..': '8', '----.': '9', '.-.-.-': '.', '--..--': ',',
  '..--..': '?', '-.-.--': '!', '-..-.': '/', '.----.': "'", '---...': ':', '-...-': '=',
}

/** Letters split by single spaces, words by " / " (already normalised). Null if any code is unknown. */
function readMorse(letters: string[][]): string | null {
  let out = ''
  for (const word of letters) {
    for (const code of word) {
      const c = MORSE[code]
      if (!c) return null
      out += c
    }
    out += ' '
  }
  return out.trim() || null
}

const words = (t: string) => t.trim().split(/\s*[/|]\s*|\s{3,}|\n+/).filter(Boolean)

/** Any two symbols as dot and dash (0/1, a/b, emoji…), both ways round. A third symbol may separate letters. */
function twoSymbolMorse(text: string): Out[] {
  const chars = [...text.trim()]
  const symbols = [...new Set(chars.filter((c) => !/[\s/|]/.test(c)))]
  if (chars.filter((c) => !/\s/.test(c)).length < 6 || symbols.length < 2 || symbols.length > 3) return []
  // real dots and dashes are plain Morse's job
  if (symbols.every((s) => s === '.' || s === '-')) return []
  const outs: Out[] = []
  const seps = symbols.length === 3 ? symbols : [null]
  for (const sep of seps) {
    const [a, b] = symbols.filter((s) => s !== sep)
    let t = text.trim()
    if (sep) t = t.split(sep).join(' ')
    for (const [dot, dash] of [
      [a, b],
      [b, a],
    ]) {
      const letters = words(t).map((w) =>
        w
          .split(/\s+/)
          .filter(Boolean)
          .map((code) => [...code].map((c) => (c === dot ? '.' : c === dash ? '-' : '?')).join('')),
      )
      const r = readMorse(letters)
      if (r && r.replace(/\s/g, '').length >= 2) outs.push({ text: r, detail: `${dot} = dot, ${dash} = dash${sep ? `, ${sep} between letters` : ''}` })
    }
  }
  return outs
}

/** "we jUst HAD": each word is one Morse letter, lower case = dot, upper case = dash (and the reverse). */
function caseMorse(text: string): Out[] {
  const tokens = text.match(/\p{L}+/gu) || []
  if (tokens.length < 4) return []
  // the cover has to be ordinary words (so Base64 soup can't play), with case flipping inside words,
  // which ordinary capitals ("McDonald", "NASA", a sentence start) don't do across several words
  const real = tokens.filter((w) => dictSet().has(w.toLowerCase())).length
  if (real / tokens.length < 0.7) return []
  const inside = tokens.filter((w) => w.length > 1 && /\p{Ll}/u.test(w) && /\p{Lu}/u.test(w.slice(1))).length
  if (inside < 2) return []
  const outs: Out[] = []
  for (const upIsDash of [true, false]) {
    let out = ''
    let ok = true
    // a sentence break or line break is a word gap
    const parts = text.split(/[.!?;\n]+/)
    for (const part of parts) {
      const ws = part.match(/\p{L}+/gu) || []
      if (!ws.length) continue
      for (const w of ws) {
        const code = [...w].map((c) => ((c !== c.toLowerCase()) === upIsDash ? '-' : '.')).join('')
        const ch = MORSE[code]
        if (!ch) {
          ok = false
          break
        }
        out += ch
      }
      if (!ok) break
      out += ' '
    }
    if (ok && out.replace(/\s/g, '').length >= 3) outs.push({ text: out.trim(), detail: upIsDash ? 'upper = dash' : 'upper = dot' })
  }
  return outs
}

// ---------- phone keypad ----------

const KEYS: Record<string, string> = { '2': 'abc', '3': 'def', '4': 'ghi', '5': 'jkl', '6': 'mno', '7': 'pqrs', '8': 'tuv', '9': 'wxyz' }
const KEY_OF: Record<string, string> = Object.fromEntries(Object.entries(KEYS).flatMap(([d, ls]) => [...ls].map((l) => [l, d])))

/** Word groups: split on "/", "|", 2+ spaces, newlines, or a lone 0 (the space key). */
function keypadWords(text: string): string[][] {
  return text
    .trim()
    .split(/\s*[/|]\s*|\s{2,}|\n+|(?:^|[\s,-])0(?=$|[\s,-])/)
    .map((w) => w.split(/[\s,.-]+/).filter(Boolean))
    .filter((w) => w.length)
}

/** Multi-tap: "44 33 555 555 666" = hello. Each group is one key pressed n times. */
function multiTap(text: string): Out[] {
  const t = text.trim()
  if (!/^[0-9\s,./|-]+$/.test(t) || !/[2-9]/.test(t)) return []
  const decodeRun = (run: string): string | null => {
    const d = run[0]
    if (!KEYS[d] || run.length > KEYS[d].length) return null
    return KEYS[d][run.length - 1]
  }
  if (/[\s,./|-]/.test(t)) {
    let out = ''
    for (const w of keypadWords(t)) {
      for (const g of w) {
        if (!/^(\d)\1*$/.test(g)) return []
        const c = decodeRun(g)
        if (!c) return []
        out += c
      }
      out += ' '
    }
    // single key presses only ("2 3 4") are what digit lists look like, not texting
    if (!/(\d)\1/.test(t)) return []
    return [{ text: out.trim() }]
  }
  // no separators: each change of digit starts a letter (two letters on one key in a row can't be told apart)
  const runs = t.match(/(\d)\1*/g) || []
  if (runs.length < 3) return []
  let out = ''
  // "3333" can be ee, fd, df, eee… With 0 between words, try each word's readings and keep a real word
  const parts: string[] = []
  let word: string[] = []
  const flush = () => {
    if (!word.length) return
    let readings = ['']
    for (const r of word) {
      const max = KEYS[r[0]].length
      const ways: string[] = []
      const split = (rest: string, acc: string) => {
        if (ways.length > 64) return
        if (!rest) return void ways.push(acc)
        for (let k = Math.min(max, rest.length); k >= 1; k--) split(rest.slice(k), acc + KEYS[r[0]][k - 1])
      }
      split(r, '')
      readings = readings.flatMap((a) => ways.map((w) => a + w)).slice(0, 4096)
    }
    // greedy (longest presses first) comes first in readings, so it wins when nothing is a word
    parts.push(readings.find((w) => dictSet().has(w)) ?? readings[0])
    word = []
  }
  for (const r of runs) {
    if (/^[01]+$/.test(r)) flush()
    else if (!KEYS[r[0]]) return []
    else word.push(r)
  }
  flush()
  out = parts.join(' ')
  return [{ text: out, detail: 'no separators: each word read as the dictionary word it can be' }]
}

/** Digit + position: "4-2 3-2 5-3" or "42 32 53" or one run "423253". */
function digitPosition(text: string): Out[] {
  const t = text.trim()
  if (!/^[0-9\s,./|^:-]+$/.test(t)) return []
  const pair = (d: string, p: string) => KEYS[d]?.[Number(p) - 1] ?? null
  let out = ''
  if (/[\s,/|]/.test(t)) {
    for (const w of t.split(/\s*[/|]\s*|\s{2,}|\n+|\s0\s/).filter(Boolean)) {
      // tokens are "42" or "4-2", "4.2", "4^2"
      for (const raw of w.split(/[\s,]+/).filter(Boolean)) {
        const tok = raw.replace(/[-.^:]/g, '')
        if (!/^\d\d$/.test(tok)) return []
        const c = pair(tok[0], tok[1])
        if (!c) return []
        out += c
      }
      out += ' '
    }
    return out.trim() ? [{ text: out.trim() }] : []
  }
  const run = t.replace(/[^0-9]/g, '')
  if (run.length < 4 || run.length % 2) return []
  for (let i = 0; i < run.length; i += 2) {
    const c = pair(run[i], run[i + 1])
    if (!c) return []
    out += c
  }
  return [{ text: out, detail: 'pairs' }]
}

/** Key digits and, separately, which letter on each key: "4823 1 2 1 1" (or the positions first). */
function keysThenPositions(text: string): Out[] {
  const tokens = text.trim().split(/[\s,;/|]+/).filter(Boolean)
  if (tokens.length < 4 || !tokens.every((t) => /^\d+$/.test(t))) return []
  const tryOrder = (keys: string, pos: string[], detail: string): Out[] => {
    if (keys.length !== pos.length || !/^[2-9]+$/.test(keys)) return []
    let out = ''
    for (let i = 0; i < keys.length; i++) {
      const c = KEYS[keys[i]][Number(pos[i]) - 1]
      if (!c) return []
      out += c
    }
    return [{ text: out, detail }]
  }
  return [
    ...tryOrder(tokens[0], tokens.slice(1), 'key digits, then the letter on each key'),
    ...tryOrder(tokens[tokens.length - 1], tokens.slice(0, -1), 'letter positions, then the key digits'),
  ]
}

// T9: digits typed one press per letter, the phone guesses the word from a dictionary
/** code → its words, most common first, and the dictionary rank of the first one */
let T9: Map<string, { words: string[]; rank: number }> | null = null
function t9Index() {
  if (T9) return T9
  T9 = new Map()
  dictionaryWords('en').forEach((w, rank) => {
    if (!/^[a-z]+$/.test(w) || (w.length === 1 && w !== 'a' && w !== 'i')) return
    const code = [...w].map((c) => KEY_OF[c]).join('')
    const e = T9!.get(code)
    if (e) e.words.push(w)
    else T9!.set(code, { words: [w], rank })
  })
  return T9
}

/** Best split of a digit run into dictionary words (common words, few pieces). */
function t9Split(run: string): { options: string[][] } | null {
  const idx = t9Index()
  const n = run.length
  const cost = new Array<number>(n + 1).fill(Infinity)
  const from = new Array<number>(n + 1).fill(-1)
  cost[0] = 0
  for (let i = 0; i < n; i++) {
    if (cost[i] === Infinity) continue
    for (let j = i + 1; j <= Math.min(n, i + 16); j++) {
      const e = idx.get(run.slice(i, j))
      if (!e) continue
      // the most common word for this code; a rare word costs more, and every extra piece costs
      const c = cost[i] + 3 + Math.log2(e.rank + 2)
      if (c < cost[j]) {
        cost[j] = c
        from[j] = i
      }
    }
  }
  if (cost[n] === Infinity) return null
  const options: string[][] = []
  for (let j = n; j > 0; j = from[j]) options.unshift(idx.get(run.slice(from[j], j))!.words.slice(0, 3))
  return { options }
}

function t9(text: string, ctx: Ctx): Out[] {
  const t = text.trim()
  if (!/^[2-9\s01,./|-]+$/.test(t) || (t.match(/[2-9]/g) || []).length < 3) return []
  const runs = t.split(/[\s01,./|-]+/).filter(Boolean)
  const options: string[][] = []
  let splits = 0
  for (const r of runs) {
    const s = t9Split(r)
    if (!s) return []
    options.push(...s.options)
    splits += s.options.length - 1
  }
  // T9 can't tell home from good or pick up from sick us: keep the best few whole sentences (a beam, word by
  // word, scored as they grow) and hand over all of them, so the right one is on the short list a reader scans
  let beam: { words: string[]; score: number; prior: number }[] = [{ words: [], score: 0, prior: 0 }]
  for (const o of options) {
    const next: { words: string[]; score: number; prior: number }[] = []
    // the options come most common first: a rarer word has to earn its place ("some" over "rome")
    for (const b of beam) o.forEach((w, k) => next.push({ words: [...b.words, w], score: -0.03 * k, prior: b.prior - 0.03 * k }))
    for (const n of next) n.score = ctx.score(n.words.join(' ')) + n.prior
    next.sort((a, b) => b.score - a.score)
    beam = next.slice(0, 20)
  }
  // a word with more than one reading was a guess, and so was every place a run got cut into words:
  // those are the freedom the guards charge for
  const ambiguous = options.filter((o) => o.length > 1).length
  return beam.slice(0, 5).map((b, rank) => {
    // name the other readings: the reader should see that T9 had a choice
    const alts = options.map((o, i) => (o.length > 1 ? `${b.words[i]} (or ${o.filter((w) => w !== b.words[i]).join('/')})` : '')).filter(Boolean)
    return {
      text: b.words.join(' '),
      detail: `${rank ? `reading ${rank + 1}; ` : ''}dictionary-guessed words${alts.length ? `; ${alts.join(', ')}` : ''}`,
      freedom: ambiguous + splits,
      // three or four letters to a key: about half a decade a press
      keys: 0.5 * b.words.join('').length + 0.5 * splits,
      guess: alts.length > 0,
    }
  })
}

// ---------- squares ----------

const POLYBIUS = 'abcdefghiklmnopqrstuvwxyz' // I/J share a cell
const TAP = 'abcdefghijlmnopqrstuvwxyz' // C/K share a cell
const SIX = 'abcdefghijklmnopqrstuvwxyz0123456789'

function digitPairs(text: string, max: number): [number, number][] | null {
  const t = text.trim()
  // tap code written as dots: ". ...." groups, two per letter
  if (/^[.\s/|]+$/.test(t)) {
    const groups = t.split(/[\s/|]+/).filter(Boolean)
    if (groups.length < 2 || groups.length % 2 || groups.some((g) => g.length > max)) return null
    const ps: [number, number][] = []
    for (let i = 0; i < groups.length; i += 2) ps.push([groups[i].length, groups[i + 1].length])
    return ps
  }
  const run = t.replace(/[\s,./|-]+/g, ' ').trim()
  const tokens = run.split(' ')
  const digits = tokens.every((x) => /^\d\d$/.test(x)) ? tokens.join('') : /^\d+$/.test(run) ? run : null
  if (!digits || digits.length < 2 || digits.length % 2) return null
  const ps: [number, number][] = []
  for (let i = 0; i < digits.length; i += 2) {
    const r = Number(digits[i])
    const c = Number(digits[i + 1])
    if (r < 1 || c < 1 || r > max || c > max) return null
    ps.push([r, c])
  }
  return ps
}

/** Polybius 5×5 and the tap code (row then column, and column then row). Word gaps survive as spaces. */
function squares(text: string): Out[] {
  const outs: Out[] = []
  if ((text.match(/\d|\./g) || []).length < 4) return []
  const dots = /^[.\s/|]+$/.test(text.trim())
  // tap code puts a wide gap between letters, so only / | and new lines part its words
  const wordsOf = text.trim().split(dots ? /\s*[/|]\s*|\n+/ : /\s*[/|]\s*|\s{2,}|\n+/).filter(Boolean)
  const decodeAll = (grid: string, size: number, swap: boolean) => {
    const parts: string[] = []
    for (const w of wordsOf) {
      const ps = digitPairs(w, size)
      if (!ps) return null
      parts.push(ps.map(([r, c]) => (swap ? grid[(c - 1) * size + r - 1] : grid[(r - 1) * size + c - 1])).join(''))
    }
    return parts.join(' ')
  }
  // a word too short for digitPairs on its own: fall back to the whole text as one run
  if (wordsOf.some((w) => !digitPairs(w, 6))) {
    wordsOf.length = 0
    wordsOf.push(text.trim())
  }
  const has6 = /6/.test(text)
  const variants: [string, number, boolean, string][] = dots
    ? [[TAP, 5, false, 'tap code']]
    : has6
      ? [[SIX, 6, false, '6×6 Polybius (a–z, 0–9)']]
      : [
          [POLYBIUS, 5, false, 'Polybius 5×5'],
          [POLYBIUS, 5, true, 'Polybius 5×5, column first'],
        ]
  for (const [grid, size, swap, detail] of variants) {
    const r = decodeAll(grid, size, swap)
    if (r && !outs.some((o) => o.text === r)) outs.push({ text: r, detail })
  }
  return outs
}

// ---------- spoken and heard ----------

const NATO: Record<string, string> = {
  alpha: 'a', alfa: 'a', bravo: 'b', charlie: 'c', delta: 'd', echo: 'e', foxtrot: 'f', golf: 'g', hotel: 'h',
  india: 'i', juliet: 'j', juliett: 'j', kilo: 'k', lima: 'l', mike: 'm', november: 'n', oscar: 'o', papa: 'p',
  quebec: 'q', romeo: 'r', sierra: 's', tango: 't', uniform: 'u', victor: 'v', whiskey: 'w', whisky: 'w',
  xray: 'x', yankee: 'y', zulu: 'z', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5',
  six: '6', seven: '7', eight: '8', nine: '9', niner: '9', tree: '3', fife: '5',
}
const NATO_GAP = new Set(['stop', 'space', 'break', 'slash'])

function nato(text: string): Out[] {
  const tokens = text
    .toLowerCase()
    .replace(/x-ray/g, 'xray')
    .split(/[\s,;.]+/)
    .filter(Boolean)
  if (tokens.length < 3) return []
  let out = ''
  let hits = 0
  const odd: string[] = []
  for (const tok of tokens) {
    // "Yankee?": the question mark belongs to the message, not the word
    const [, word, mark] = tok.match(/^(.*?)([?!]*)$/) as RegExpMatchArray
    if (tok === '/' || tok === '|' || NATO_GAP.has(tok)) out += ' '
    else if (NATO[word]) {
      out += NATO[word] + mark
      hits++
    } else odd.push(tok)
  }
  // a stray word or two (junk, a label) is skipped and paid for; more than that and it isn't NATO
  if (hits < 3 || odd.length > Math.max(1, Math.floor(tokens.length * 0.12))) return []
  const plain = out.replace(/\s+/g, ' ').trim()
  return [odd.length ? { text: plain, detail: `skipped ${JSON.stringify(odd.join(' ').slice(0, 20))}`, cost: 0.03 + (0.8 * odd.length) / tokens.length } : { text: plain }]
}

const DTMF_LOW = [697, 770, 852, 941]
const DTMF_HIGH = [1209, 1336, 1477, 1633]
const DTMF_KEYS = ['123A', '456B', '789C', '*0#D']

/** DTMF tone pairs ("697+1209 770+1336") to the keys pressed. */
function dtmf(text: string): Out[] {
  const nums = (text.match(/\d{3,4}/g) || []).map(Number)
  if (nums.length < 4 || nums.length % 2 || /[^\d\s,;+/&|()Hhz-]/.test(text)) return []
  let out = ''
  for (let i = 0; i < nums.length; i += 2) {
    let [a, b] = [nums[i], nums[i + 1]]
    if (a > b) [a, b] = [b, a]
    const r = DTMF_LOW.indexOf(a)
    const c = DTMF_HIGH.indexOf(b)
    if (r < 0 || c < 0) return []
    out += DTMF_KEYS[r][c]
  }
  return [{ text: out }]
}

const E = 'encoding' as const
const G = 'Keypads & signals' as const
const wrap = (f: (t: string) => Out[]) => (t: string, _ctx: Ctx) => f(t)

export const TELECOM: Transform[] = [
  { id: 'morse2', label: 'Two-symbol Morse', group: G, kind: E, about: 'Any two symbols as dot and dash (0/1, a/b, emoji), either way round', run: wrap(twoSymbolMorse) },
  { id: 'caseMorse', label: 'Morse in letter case', group: G, kind: E, about: 'One Morse letter per word: lower = dot, upper = dash (or the reverse)', run: wrap(caseMorse) },
  { id: 'multitap', label: 'Phone multi-tap', group: G, kind: E, about: '44 33 555 555 666 = hello', run: wrap(multiTap) },
  { id: 'keysPos', label: 'Keypad keys + positions', group: G, kind: E, about: 'A run of key digits and a separate list of letter positions (4823 1 2 1 1)', run: wrap(keysThenPositions) },
  { id: 'keypos', label: 'Keypad digit + position', group: G, kind: E, about: '4-2 3-2 = he (key, then which letter on it)', run: wrap(digitPosition) },
  { id: 't9', label: 'T9', group: G, kind: 'cipher', about: 'One press per letter, words guessed from the dictionary', run: t9 },
  { id: 'squares', label: 'Polybius / tap code', group: G, kind: E, about: 'Row-column digit pairs (5×5, 6×6) or tap-code dots', run: wrap(squares) },
  { id: 'nato', label: 'NATO alphabet', group: G, kind: E, about: 'Alfa Bravo Charlie…, digits as one two tree', run: wrap(nato) },
  { id: 'dtmf', label: 'DTMF tones', group: G, kind: E, about: 'Tone pairs like 697+1209 to the keys pressed', run: wrap(dtmf) },
]

