// A whole sentence's letters shuffled. Two ways it's done:
// - the gaps between words left where they were: find dictionary words of exactly those lengths that use up
//   exactly those letters (brute force, common words first, pruned by the letters still left);
// - the gaps shuffled too ("wuoh oheay…" whose first word is five letters): build the sentence word by word,
//   each next word one that commonly follows the last (or a common word), using up the letters as it goes,
//   keeping the likeliest few hundred partial sentences (a beam) at every step.
// Either way the sentences are ranked by word order, and every one is a best guess, never "decoded".
import { orders } from './evidence'
import { pairLogP, sentenceLogP, successors, wordFlow, wordLogP } from './flow'
import { keyWords } from './score'
import { alphabetById, chiPerLetter, letterCounts } from './alphabets'
import type { Ctx, Out, Transform } from './transforms'

const EN = alphabetById('en')

const A = 97
const counts = (w: string) => {
  const c = new Array<number>(26).fill(0)
  for (const ch of w) c[ch.charCodeAt(0) - A]++
  return c
}

// one- and two-letter words are where junk sneaks in: only real ones
const SHORT = new Set(['a', 'i', 'of', 'to', 'in', 'it', 'is', 'on', 'at', 'be', 'as', 'by', 'we', 'he', 'an', 'or', 'do', 'if', 'my', 'me', 'no', 'so', 'up', 'us', 'go', 'am', 'oh', 'hi', 'ok'])

let INDEX: { n: number; byLen: Map<number, { w: string; c: number[]; rank: number }[]> } | null = null
function index(n: number) {
  if (INDEX && INDEX.n === n) return INDEX.byLen
  const byLen = new Map<number, { w: string; c: number[]; rank: number }[]>()
  keyWords('en', n).forEach((w, rank) => {
    if (!/^[a-z]+$/.test(w) || (w.length <= 2 && !SHORT.has(w))) return
    const list = byLen.get(w.length) ?? []
    list.push({ w, c: counts(w), rank })
    byLen.set(w.length, list)
  })
  for (const w of SHORT) if (w.length === 1) byLen.set(1, [...(byLen.get(1) ?? []), { w, c: counts(w), rank: 0 }])
  INDEX = { n, byLen }
  return byLen
}

const fits = (c: number[], need: number[]) => {
  for (let i = 0; i < 26; i++) if (c[i] > need[i]) return false
  return true
}

const stutter = (ws: string[]) => ws.reduce((n, w, i) => n + (i && ws[i - 1] === w ? 1 : 0), 0)

/** Sentences of any word lengths that use exactly these letters, found by a beam over likely word pairs. */
function freeAnagram(letters: string, dictSize: number, width: number, deadline: number): { words: string[]; s: number }[] {
  const byLen = index(dictSize)
  const known = new Map<string, number[]>()
  for (const list of byLen.values()) for (const { w, c } of list) known.set(w, c)
  // fallback next words when no common pair fits: the commonest words of the dictionary
  const common = keyWords('en', 3000).filter((w) => known.has(w))
  type State = { words: string[]; need: number[]; left: number; s: number }
  let beam: State[] = [{ words: [], need: counts(letters), left: letters.length, s: 0 }]
  const done: State[] = []
  for (let step = 0; step < 16 && beam.length; step++) {
    const next: State[] = []
    // likeliest first, so what the clock cuts off is the least likely part
    for (const st of beam) {
      if (performance.now() > deadline) break
      const last = st.words[st.words.length - 1] ?? '<s>'
      const seen = new Set<string>()
      const tryWord = (w: string, lp: number) => {
        if (seen.has(w)) return
        seen.add(w)
        const c = known.get(w)
        if (!c || w.length > st.left || !fits(c, st.need)) return
        const need = st.need.map((x, i) => x - c[i])
        const s2: State = { words: [...st.words, w], need, left: st.left - w.length, s: st.s + lp }
        if (s2.left === 0) done.push(s2)
        else next.push(s2)
      }
      for (const [w, lp] of successors(last)) tryWord(w, lp)
      for (const w of common) tryWord(w, pairLogP(last, w))
    }
    // weighed per letter used, not per word: per word, "oh oh you are well" beats "hello how are you" just
    // by being made of cheap little words; per letter, every word has to pay for the letters it takes.
    // The same word twice in a row ("oh oh") pays extra: real sentences rarely stutter
    const per = (x: State) => (x.s - 0.8 * stutter(x.words)) / (letters.length - x.left)
    beam = next.sort((a, b) => per(b) - per(a)).slice(0, width)
  }
  const total = letters.length
  return done
    .map((d) => ({ words: d.words, s: (d.s - 0.8 * stutter(d.words)) / total + (0.02 * d.words.reduce((a, w) => a + wordLogP(w), 0)) / total }))
    .sort((a, b) => b.s - a.s)
}

function sentenceAnagram(text: string, ctx: Ctx): Out[] {
  // any bag of letters makes *some* sentences, so: only when digging deeper, only near the top of a chain
  if (!ctx.deep || (ctx.depth ?? 0) > 1) return []
  const words = text.toLowerCase().match(/[a-z]+/g)
  // only plain letters and spaces (a little punctuation): that's what keeps its shape when shuffled
  if (!words || words.length > 10 || /[^a-z\s.,!?'":;-]/i.test(text)) return []
  const letters = words.join('')
  if (letters.length < 6 || letters.length > 48) return []
  // already a sentence: nothing to unshuffle
  if (ctx.score(text) > 0.6) return []
  // shuffling keeps the language's letter frequencies; random letters don't have them
  const { counts: lc, n } = letterCounts(letters, EN)
  if (chiPerLetter(lc, n, EN) > (n < 20 ? 1.6 : 1.1)) return []
  // what a reading costs (the weights are what make tricky cases come out right). Three parts:
  // - the operation: lengths kept is a tighter claim than gaps shuffled too (each-word unscrambling, in
  //   words.ts, is tighter still at 0.03);
  // - how many sentences fit: picking one of 300 is a weaker claim than one of 3, so log10 of the count;
  // - the reading's rank among them, and how badly it reads as a sentence.
  const flowOk = (s: string) => wordFlow(s) ?? -4
  const price = (base: number, fit: number, rank: number, s: string) =>
    base + 0.04 * Math.log10(Math.max(1, fit)) + 0.012 * rank + Math.max(0, -3.5 - flowOk(s)) * 0.05
  const ms = Math.max(50, ctx.msLeft ?? 5000)
  const t0 = performance.now()
  const out: Out[] = []
  const tail = text.trim().match(/[.!?]+$/)?.[0] ?? ''

  // 1. word lengths kept
  if (words.length >= 2) {
    const found = keepLengths(words, ctx, t0 + 0.4 * ms)
    // put the words back into the original spacing and punctuation, keeping capitals where they were
    const rebuild = (ws: string[]) => {
      let i = 0
      return text.replace(/[a-z]+/gi, (orig) => {
        const w = ws[i++]
        return orig === orig.toUpperCase() && orig.length > 1 ? w.toUpperCase() : orig[0] === orig[0].toUpperCase() ? w[0].toUpperCase() + w.slice(1) : w
      })
    }
    for (const [i, s] of found.texts.map(rebuild).entries()) {
      if (s.toLowerCase() === text.toLowerCase()) continue
      out.push({ text: s, detail: `word lengths kept, ${found.total} sentences fit${i ? `, reading ${i + 1}` : ''}`, cost: price(0.08, found.total, i, s), keys: orders(s.toLowerCase().replace(/[^a-z]/g, '')), guess: true })
    }
  }

  // 2. the gaps shuffled too (up to 30 letters: past that the beam gets lost)
  if (letters.length <= 30) {
    const free = freeAnagram(letters, ctx.num('dictWords'), ctx.num('beam'), t0 + 0.8 * ms)
    for (const [i, f] of free.slice(0, 10).entries())
      out.push({ text: f.words.join(' ') + tail, detail: `letters and gaps shuffled, ${free.length} sentences fit${i ? `, reading ${i + 1}` : ''}`, cost: price(0.14, free.length, i, f.words.join(' ')), keys: orders(f.words.join('')), guess: true })
  }
  return out
}

/** Dictionary sentences with exactly these word lengths and letters, best by word order first. */
function keepLengths(words: string[], ctx: Ctx, deadline: number): { texts: string[][]; total: number } {
  const byLen = index(ctx.num('dictWords'))
  const need = counts(words.join(''))
  // the longest words first: they constrain the letters most
  const order = words.map((_, i) => i).sort((a, b) => words[b].length - words[a].length)
  const pick = new Array<string>(words.length)
  const found: { words: string[]; prior: number }[] = []
  let nodes = 0
  let late = false
  const maxNodes = ctx.num('maxNodes')
  const rec = (k: number, prior: number) => {
    if (nodes++ > maxNodes || found.length > 5000 || late) return
    if ((nodes & 255) === 0 && performance.now() > deadline) late = true
    if (k === order.length) {
      found.push({ words: [...pick], prior })
      return
    }
    const slot = order[k]
    for (const { w, c, rank } of byLen.get(words[slot].length) ?? []) {
      if (!fits(c, need)) continue
      for (let i = 0; i < 26; i++) need[i] -= c[i]
      pick[slot] = w
      // common words are likelier: log of the rank, so the 10th word costs a little more than the 1st
      rec(k + 1, prior - Math.log10(rank + 10))
      for (let i = 0; i < 26; i++) need[i] += c[i]
    }
  }
  rec(0, 0)
  // word order decides (from the start of a sentence: "hale whole or you" doesn't start like one), plus how
  // common the words are, then the full scorer on the best few dozen
  const best = found
    .map(({ words: ws, prior }) => ({ ws, s: sentenceLogP(ws) / ws.length + 0.15 * (prior / ws.length) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 40)
    .map((x) => ({ ...x, s: x.s + 2 * ctx.score(x.ws.join(' ')) }))
    .sort((a, b) => b.s - a.s)
  // the best several: word order narrows it down, Instinct (or whoever reads the list) picks the sentence
  return { texts: best.slice(0, 6).map((x) => x.ws), total: found.length }
}

export const ANAGRAM: Transform[] = [
  {
    id: 'sentenceAnagram',
    label: 'Sentence anagram',
    group: 'Ciphers',
    kind: 'cipher',
    noRepeat: true,
    heavy: true,
    about: 'All the letters of a sentence shuffled (word lengths kept, or the gaps shuffled too): dictionary sentences that fit, ranked by word order',
    params: [
      { key: 'dictWords', label: 'Dictionary size', default: 10000, min: 1000, max: 105000, step: 1000 },
      { key: 'maxNodes', label: 'Search steps (lengths kept)', default: 200000, min: 10000, max: 5000000, step: 10000 },
      { key: 'beam', label: 'Sentences kept per step (gaps shuffled)', default: 300, min: 20, max: 5000, step: 10 },
    ],
    run: sentenceAnagram,
  },
]
