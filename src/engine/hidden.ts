// Hidden in plain text: a normal-looking message whose every 3rd word, or the first letters of its words or
// lines, spell the real one ("The Gloria Scott": every third word from the first). Only tried on text that
// already reads, which is where these hide, and every pick of n/offset/side is paid for.
// Also symbols for letters: a text of ‡ † ; 8 ) like "The Gold-Bug" becomes letters by frequency, which
// the substitution solver then finishes.
import { wordFlow } from './flow'
import { MONO } from './mono'
import type { Ctx, Out, Transform } from './transforms'

// hyphens split words: "Head-keeper" counts as two in a word-skip puzzle
const WORDS = /[\p{L}\p{N}'’]+/gu
const ord = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`

function everyNth(text: string, ctx: Ctx): Out[] {
  const words = text.match(WORDS) ?? []
  // hidden in what was given, not in something decoded out of it (a decoded sentence's every 4th word is
  // just some of its words)
  if (words.length < 12 || (ctx.depth ?? 0) > 0 || ctx.score(text) < 0.5) return []
  const picks: { text: string; detail: string; f: number }[] = []
  for (let n = 2; n <= 5; n++)
    for (let k = 0; k < n; k++) {
      const pick = words.filter((_, i) => i % n === k)
      // real words in any order score as "real words"; a message's words also follow each other the way
      // the language does, so rank the picks by word order (the Gloria Scott's "the game is up" wins)
      // evidence adds up over the pairs: a short pick of small words can flow by chance, a long one can't
      const f = wordFlow(pick.join(' '))
      if (pick.length >= 4 && f !== null) picks.push({ text: pick.join(' '), detail: `every ${ord(n)} word from the ${ord(k + 1)}`, f: (f + 4.3) * (pick.length - 1) })
    }
  // the best-flowing few, priced so they don't outrank the text as written on local scores alone (it reads
  // too): they're leads for Instinct (or whoever reads the list), which can tell a message from word salad
  return picks
    .sort((a, b) => b.f - a.f)
    .slice(0, 4)
    .map(({ text, detail }) => ({ text, detail, cost: 0.28, keys: 1.2 }))
}

// priced like every-n-th words: the text as written reads, so these are leads (an acrostic poem's lines
// are the likeliest, a word's last letters the least), and never the winner on local scores alone
function letters(text: string, ctx: Ctx): Out[] {
  if ((ctx.depth ?? 0) > 0 || ctx.score(text) < 0.5) return []
  const out: Out[] = []
  const words = (text.match(/\p{L}+/gu) ?? []).filter((w) => w.length > 0)
  if (words.length >= 6) {
    out.push({ text: words.map((w) => w[0]).join(''), detail: 'first letter of every word', cost: 0.2 })
    out.push({ text: words.map((w) => w[w.length - 1]).join(''), detail: 'last letter of every word', cost: 0.25 })
    for (const [k, name] of [[1, 'second'], [2, 'third']] as const) if (words.every((w) => [...w].length > k)) out.push({ text: words.map((w) => [...w][k]).join(''), detail: `${name} letter of every word`, cost: 0.2 })
  }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length >= 3) {
    const first = lines.map((l) => l.match(/\p{L}/u)?.[0] ?? '').join('')
    if (first.length >= 3) out.push({ text: first, detail: 'first letter of every line', cost: 0.12 })
  }
  return out
}

const EN_ORDER = 'etaoinshrdlucmfwypvbgkjqxz'

/** A cipher of symbols (no letters at all): give each symbol a letter by frequency, then let the substitution
 *  solver finish. The frequency guess alone is e/t/a/o soup that reads like "eat tea one", so only the
 *  solved text comes out. */
function symbols(text: string, ctx: Ctx): Out[] {
  if ((ctx.depth ?? 0) > 0 || /\p{L}/u.test(text)) return []
  // marks that only ever close a word are what they look like, not letters
  const words = text.trim().split(/\s+/)
  const marks = new Set(words.length < 3 ? '' : [...'.,!?;:'].filter((m) => words.every((w) => !w.replace(/[.,!?;:]+$/, '').includes(m))))
  const body = [...text].filter((c) => !/\s/.test(c) && !marks.has(c))
  if (body.length < 60) return []
  const counts = new Map<string, number>()
  for (const c of body) counts.set(c, (counts.get(c) ?? 0) + 1)
  // fewer symbols than this is a code (binary, Morse, digits), not an alphabet
  if (counts.size < 12 || counts.size > 26) return []
  const order = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c)
  const map = new Map(order.map((c, i) => [c, EN_ORDER[i]]))
  const letters = [...text].map((c) => map.get(c) ?? (/\s/.test(c) || marks.has(c) ? c : '')).join('').replace(/[^\S ]+/g, '')
  const solver = MONO.find((t) => t.id === 'substitution')!
  return solver.run(letters, { ...ctx, depth: 0 }).map((o) => ({ ...o, detail: `${counts.size} symbols as letters; ${o.detail}` }))
}

export const HIDDEN: Transform[] = [
  {
    id: 'everyNth',
    label: 'Every n-th word',
    group: 'Ciphers',
    kind: 'cipher',
    noRepeat: true,
    about: 'A normal-looking text whose every 2nd–5th word is the message',
    run: everyNth,
  },
  {
    id: 'acrostic',
    label: 'First or last letters',
    group: 'Ciphers',
    kind: 'cipher',
    noRepeat: true,
    about: 'The first letters of the words or lines (acrostic), or the last letters of the words',
    run: letters,
  },
  {
    id: 'symbols',
    label: 'Symbols for letters',
    group: 'Ciphers',
    kind: 'cipher',
    noRepeat: true,
    about: 'Each symbol stands for a letter (Poe’s Gold-Bug): letters by frequency, then the substitution solver',
    heavy: true,
    params: [
      { key: 'minLetters', label: 'Min symbols', default: 60, min: 20, max: 400 },
      { key: 'restarts', label: 'Restarts', default: 150, min: 1, max: 5000 },
      { key: 'restartsDeep', label: 'Restarts (deep)', default: 600, min: 1, max: 5000 },
    ],
    run: symbols,
  },
]
