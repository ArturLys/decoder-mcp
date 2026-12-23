// Fast local "does this look human?" score, 0..1, plus a language guess.
import data from './data/langs.json'
import big from './data/en-big.json'
import { evidence } from './evidence'
import { knownLogP, togetherness } from './flow'

export type Lang = 'en' | 'de' | 'fr' | 'es' | 'uk' | 'ru' | 'ar' | 'ja' | 'zh' | 'ko'
export type LangChoice = 'auto' | Lang

export const LANG_NAMES: Record<Lang, string> = {
  en: 'English',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  uk: 'Ukrainian',
  ru: 'Russian',
  ar: 'Arabic',
  ja: 'Japanese',
  zh: 'Chinese',
  ko: 'Korean',
}

/** n = 4 (letter quadgrams) for alphabets, 2 (character pairs) for ja/zh/ko */
type Model = { n: number; words: Set<string>; quads: Map<string, number>; floor: number; calib: [number, number] }
export type ModelLang = 'en' | 'de' | 'fr' | 'es' | 'uk' | 'ru' | 'ar' | 'ja' | 'zh' | 'ko'

const raw = data as unknown as Record<
  ModelLang,
  { n: number; words: string[]; quads: Record<string, number>; floor: number; calib: [number, number] }
>
const MODELS = {} as Record<ModelLang, Model>
for (const [lang, m] of Object.entries(raw) as [ModelLang, (typeof raw)[ModelLang]][]) {
  const quads = new Map(Object.entries(m.quads))
  MODELS[lang] = { n: m.n, words: new Set(m.words), quads, floor: m.floor, calib: m.calib }
}

/** Build the flat tables now, so no search pays for them out of its budget. */
export const warmScore = () => {
  for (const l of LATIN) (fullTable(l), quadTable('abcdefghijklmnopqrstuvwxyz', l), deleteSet(l))
}

const LATIN = new Set<ModelLang>(['en', 'de', 'fr', 'es'])
const BY_SCRIPT: Record<string, ModelLang[]> = {
  Latin: ['en', 'de', 'fr', 'es'],
  Cyrillic: ['uk', 'ru'],
  Arabic: ['ar'],
  // kanji-only text could be either
  Han: ['zh', 'ja'],
  Kana: ['ja'],
  Hangul: ['ko'],
}

const SCRIPTS: [string, RegExp][] = [
  ['Latin', /\p{Script=Latin}/u],
  ['Cyrillic', /\p{Script=Cyrillic}/u],
  ['Arabic', /\p{Script=Arabic}/u],
  ['Han', /\p{Script=Han}/u],
  ['Kana', /[\p{Script=Hiragana}\p{Script=Katakana}ー]/u],
  ['Hangul', /\p{Script=Hangul}/u],
  ['Greek', /\p{Script=Greek}/u],
  ['Hebrew', /\p{Script=Hebrew}/u],
  ['Devanagari', /\p{Script=Devanagari}/u],
  ['Thai', /\p{Script=Thai}/u],
]

export interface Analysis {
  score: number
  script: string | null
  lang: Lang | null
  /** 0..1: clean, typed-looking characters (see charSanity, tagShape), whatever the words say */
  typed: number
}

const isLetter = /\p{L}/u
const isBad = /[\p{Cc}�]/u
// punctuation ordinary sentences use, in several languages
const PUNCT = /[.,!?;:'"«»„“”‘’\-–—()…،؟。、！？「」・]/u
const PUNCT_G = new RegExp(PUNCT.source, 'gu')

/** The most common words of a language, most common first. */
export const dictionaryWords = (lang: ModelLang): string[] => raw[lang].words

// ~97k rarer real English words of 4+ letters (scripts/build-dict.mjs), past the 8k common ones. They
// count as words when spelled exactly; typo tolerance stays on the common 8k, or junk would match them
const BIG = big as string[]
const BIG_EN = new Set(BIG)
export const isBigWord = (w: string) => BIG_EN.has(w)
let KEYS: string[] | null = null
/** Words to try as cipher keys, most common first: the 8k, then (English) the big list. */
export const keyWords = (lang: ModelLang, n: number): string[] =>
  lang === 'en' ? (KEYS ??= [...raw.en.words, ...BIG]).slice(0, n) : raw[lang].words.slice(0, n)

/** Quadgram log-probs as a flat table over an alphabet: index ((a*n+b)*n+c)*n+d.
 *  Made for hill-climbing keys, so it's deliberately smooth: only the most common quadgrams,
 *  with a soft floor. The full model's deep floor turns one wrong key letter into a cliff. */
const tables = new Map<string, Float32Array>()
const CLIMB_QUADS = 6000
export function quadTable(letters: string, lang: ModelLang): Float32Array {
  const id = `${lang}:${letters}`
  let t = tables.get(id)
  if (!t) {
    const n = letters.length
    const m = MODELS[lang]
    const top = [...m.quads].sort((x, y) => y[1] - x[1]).slice(0, CLIMB_QUADS)
    const floor = top[top.length - 1][1] - 0.7
    t = new Float32Array(n ** 4).fill(floor)
    for (const [q, lp] of top) {
      const [a, b, c, d] = [...q].map((ch) => letters.indexOf(ch))
      if (a >= 0 && b >= 0 && c >= 0 && d >= 0) t[((a * n + b) * n + c) * n + d] = lp
    }
    tables.set(id, t)
  }
  return t
}

// the whole model as a flat table for texts written in a–z only, which is nearly everything the search scores
const FULL = new Map<ModelLang, Float32Array>()
function fullTable(lang: ModelLang): Float32Array {
  let t = FULL.get(lang)
  if (!t) {
    const m = MODELS[lang]
    t = new Float32Array(26 ** 4).fill(m.floor)
    for (const [q, lp] of m.quads) {
      let at = 0
      for (const c of q) {
        const i = c.charCodeAt(0) - 97
        at = i >= 0 && i < 26 && at >= 0 ? at * 26 + i : -1
      }
      if (at >= 0) t[at] = lp
    }
    FULL.set(lang, t)
  }
  return t
}

/** a–z letters of a text as 0–25, or null when it has any other letter. */
function azOnly(text: string): Uint8Array | null {
  const out = new Uint8Array(text.length)
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c >= 97 && c <= 122) out[n++] = c - 97
    else if (c >= 65 && c <= 90) out[n++] = c - 65
    else if (c > 127 && isLetter.test(text[i])) return null
  }
  return out.subarray(0, n)
}

/** Mean log10 n-gram probability of the text's letters (spaces/punctuation dropped). */
export function quadFitness(text: string, lang: ModelLang, az = MODELS[lang].n === 4 && LATIN.has(lang) ? azOnly(text) : null): number {
  const m = MODELS[lang]
  if (az) {
    if (az.length < 4) return m.floor
    const t = fullTable(lang)
    let at = (az[0] * 26 + az[1]) * 26 + az[2]
    let sum = 0
    for (let i = 3; i < az.length; i++) {
      at = (at % 17576) * 26 + az[i]
      sum += t[at]
    }
    return sum / (az.length - 3)
  }
  const chars = [...text.toLowerCase()].filter((c) => isLetter.test(c))
  if (chars.length < m.n) return m.floor
  let sum = 0
  let k = 0
  for (let i = 0; i + m.n <= chars.length; i++) {
    let g = chars[i]
    for (let j = 1; j < m.n; j++) g += chars[i + j]
    sum += m.quads.get(g) ?? m.floor
    k++
  }
  return sum / k
}

// mean n-gram log-prob mapped to 0..1 with each language's own calibration (measured at build time:
// 0 = above nearly all random letters of that alphabet, 1 = below most real text)
const fitTo01 = (f: number, lang: ModelLang) => {
  const [lo, hi] = MODELS[lang].calib
  return Math.max(0, Math.min(1, (f - lo) / (hi - lo)))
}

// one-letter typo lookup (SymSpell style): every word with one letter deleted, built once per language
const deletes = new Map<ModelLang, Set<string>>()
function deleteSet(lang: ModelLang): Set<string> {
  let d = deletes.get(lang)
  if (!d) {
    d = new Set()
    for (const w of MODELS[lang].words) {
      if (w.length < 4) continue
      for (let i = 0; i < w.length; i++) d.add(w.slice(0, i) + w.slice(i + 1))
    }
    deletes.set(lang, d)
  }
  return d
}

/** 1 for a dictionary word, 0.7 for a word one typo away from one (≥4 letters), else 0. */
function wordHit(w: string, lang: ModelLang): number {
  const words = MODELS[lang].words
  // subtitle word lists are full of stray "e", "t", "te": one- and two-letter words count only when
  // they are real ones (the same rule the run-on splitter uses)
  if ([...w].length <= 2) return shortOk(lang).has(w) ? 1 : 0
  // rare words only from five letters: random letters hit short rare ones ("tute") too easily
  if (words.has(w) || (lang === 'en' && w.length >= 5 && BIG_EN.has(w))) return 1
  // short words are too easy to hit by accident ("hdem" is one letter from "dem")
  if (w.length < 5) return 0
  const d = deleteSet(lang)
  if (d.has(w)) return 0.7 // a letter was dropped ("slpt")
  for (let i = 0; i < w.length; i++) {
    const del = w.slice(0, i) + w.slice(i + 1)
    // a letter was added ("tommorow"), or changed/swapped ("quikc", "duadly")
    if (words.has(del) || d.has(del)) return 0.7
  }
  return 0
}

// when splitting run-on text, short pieces are where random letters sneak through: single letters count
// only where they are real words, and two-letter words only from the language's most common 300
const SINGLE_OK: Partial<Record<ModelLang, string>> = { en: 'ai', fr: 'ay', es: 'aeoy', de: '', uk: 'івузяаоій', ru: 'ивскуяао' }
const shortCache = new Map<ModelLang, Set<string>>()
export function shortOk(lang: ModelLang): Set<string> {
  let s = shortCache.get(lang)
  if (!s) {
    s = new Set([...(SINGLE_OK[lang] ?? '')])
    for (const w of raw[lang].words.slice(0, 300)) if ([...w].length === 2) s.add(w)
    shortCache.set(lang, s)
  }
  return s
}
const MAX_WORD = 16

/** Split text without spaces into dictionary words. Returns the words and the share of letters covered. */
export function segment(token: string, lang: ModelLang = 'en'): { words: string[]; covered: number } {
  const words = MODELS[lang].words
  const n = token.length
  // best[i] = most letters covered in token[0..i), with fewer pieces breaking ties
  const best = new Array<number>(n + 1).fill(-1)
  const pieces = new Array<number>(n + 1).fill(0)
  const from = new Array<number>(n + 1).fill(-1)
  best[0] = 0
  for (let i = 0; i < n; i++) {
    if (best[i] < 0) continue
    // skip one letter uncovered
    if (best[i] > best[i + 1] || (best[i] === best[i + 1] && pieces[i] + 1 < pieces[i + 1])) {
      best[i + 1] = best[i]
      pieces[i + 1] = pieces[i] + 1
      from[i + 1] = -(i + 1) // marks a skipped letter
    }
    for (let j = i + 1; j <= Math.min(n, i + MAX_WORD); j++) {
      const w = token.slice(i, j)
      // rare words only from six letters: shorter rare ones ("slows") let a split cover random letters
      if (w.length < 3 ? !shortOk(lang).has(w) : !words.has(w) && !(lang === 'en' && w.length >= 6 && BIG_EN.has(w))) continue
      const cov = best[i] + w.length
      if (cov > best[j] || (cov === best[j] && pieces[i] + 1 < pieces[j])) {
        best[j] = cov
        pieces[j] = pieces[i] + 1
        from[j] = i
      }
    }
  }
  const out: string[] = []
  let k = n
  while (k > 0) {
    const f = from[k]
    if (f < 0) {
      out.push(token[k - 1])
      k--
    } else {
      out.push(token.slice(f, k))
      k = f
    }
  }
  return { words: out.reverse(), covered: n ? best[n] / n : 0 }
}

/** How much a run-on word's split says, 0–1. Any seven letters fall into "a", "aa", "twet": a split means
 *  something when its words are likelier than the same number of random letters. Counted in decades: a random
 *  letter is worth log10(26) = 1.4, "you" costs 1.9, a word nobody uses 7. Two decades clear is a real split. */
function splitWorth(words: string[], letters: number, lang: ModelLang): number {
  if (lang !== 'en') return words.length <= letters / 3 ? 1 : 0.5
  let cost = 0
  for (const w of words) cost += w.length === 1 && w !== 'a' && w !== 'i' ? 2 : -(knownLogP(w) ?? -7)
  return Math.max(0, Math.min(1, (Math.log10(26) * letters - cost) / 2))
}

const shareCache = new Map<string, [number, number]>()
/** [hits, words] of one lower-case token, run-on words split first. */
function tokenHits(w: string, lang: ModelLang): [number, number] {
  const key = lang + w
  const had = shareCache.get(key)
  if (had) return had
  const h = wordHit(w, lang)
  let r: [number, number] = [h, 1]
  if (h === 0 && w.length >= 6) {
    // "iloveyou": count it as the words it splits into, weighted by how much of it they cover
    const seg = segment(w, lang)
    const parts = Math.max(1, seg.words.length)
    r = [seg.covered > 0.85 ? parts * seg.covered * splitWorth(seg.words, w.length, lang) : 0, parts]
  }
  if (shareCache.size > 20000) shareCache.clear()
  shareCache.set(key, r)
  return r
}

/** Share of the text's words that are real (typos count partly). Run-on words get split first. */
function wordShare(text: string, lang: ModelLang): number {
  // the ends of "don't", "it's", "we'll" and the units of "5 pm", "3rd" are no words of their own
  const tokens = text.toLowerCase().replace(/(\p{L})['’](?:s|t|d|m|ll|re|ve)(?!\p{L})/gu, '$1').replace(/(\d\s?)(?:am|pm|st|nd|rd|th|km|kg|cm|mm|min|sec|h)(?!\p{L})/gu, '$1').match(/\p{L}+/gu)
  if (!tokens || tokens.length === 0) return 0
  let hits = 0
  let total = 0
  for (const w of tokens) {
    const [h, n] = tokenHits(w, lang)
    hits += h
    total += n
  }
  return hits / total
}

const ENGLISH_PRIOR = 0.92

/** 1 for ordinary text, lower when nearly every "word" is a single letter ("a b c d e f"): real sentences
 *  have a few one-letter words, never only those. */
export function spelledOutFactor(text: string): number {
  const tokens = text.match(/\p{L}+/gu) || []
  if (tokens.length < 4) return 1
  const single = tokens.filter((t) => [...t].length === 1).length / tokens.length
  return single <= 0.5 ? 1 : Math.max(0.2, 1 - (single - 0.5) * 1.6)
}

/** 1 for ordinary text, lower when a long text uses only a handful of letters ("eti teete tse": what
 *  Morse or keypad junk decodes to). 25 letters of real writing use about 13 different ones. */
export function varietyFactor(text: string): number {
  const letters = [...text.toLowerCase()].filter((c) => isLetter.test(c))
  if (letters.length < 16) return 1
  const expected = Math.min(22, 2.6 * Math.sqrt(letters.length))
  const r = new Set(letters).size / (0.55 * expected)
  return r >= 1 ? 1 : r * r
}

/** 1 for ordinary text, lower when a few quadgrams repeat over and over. */
export function repetitionFactor(text: string): number {
  const chars = [...text.toLowerCase()].filter((c) => isLetter.test(c))
  const total = chars.length - 3
  if (total < 8) return 1
  const seen = new Set<string>()
  for (let i = 0; i < total; i++) seen.add(chars[i] + chars[i + 1] + chars[i + 2] + chars[i + 3])
  const ratio = seen.size / total
  return ratio >= 0.55 ? 1 : Math.max(0, ratio / 0.55) ** 2
}

/** Score how much a string looks like natural text in any supported language. */
export function analyze(text: string, prefer: LangChoice = 'auto'): Analysis {
  const chars = [...text]
  const len = chars.length
  if (len === 0) return { score: 0, script: null, lang: null, typed: 0 }

  let bad = 0
  let symbols = 0
  let letters = 0
  let digits = 0
  let spaces = 0
  const scripts = new Map<string, number>()
  for (const c of chars) {
    if (c === '\n' || c === '\t' || c === '\r') {
      spaces++
      continue
    }
    if (isBad.test(c)) {
      bad++
      continue
    }
    if (c === ' ') spaces++
    else if (c >= '0' && c <= '9') digits++
    else if (!isLetter.test(c)) {
      if (!PUNCT.test(c)) symbols++
    } else {
      letters++
      for (const [name, re] of SCRIPTS) {
        if (re.test(c)) {
          scripts.set(name, (scripts.get(name) || 0) + 1)
          break
        }
      }
    }
  }
  if (letters === 0) return { score: 0, script: null, lang: null, typed: 0 }

  let script: string | null = null
  let scriptN = 0
  for (const [name, n] of scripts) {
    if (n > scriptN) {
      script = name
      scriptN = n
    }
  }
  // Japanese mixes Han and Kana: count them together
  const han = scripts.get('Han') || 0
  const kana = scripts.get('Kana') || 0
  if (kana > 0 && (script === 'Han' || script === 'Kana')) {
    script = 'Kana'
    scriptN = han + kana
  }
  const purity = scriptN / letters

  let base: number
  let lang: Lang | null = null
  const models = script ? BY_SCRIPT[script] : undefined

  if (models) {
    const pool = prefer !== 'auto' && (models as string[]).includes(prefer) ? [prefer as ModelLang] : models
    let best = -1
    const tokens = (text.match(/\p{L}+/gu) || []).length
    const az = script === 'Latin' ? azOnly(text) : null
    const prior = (l: ModelLang) => (prefer === 'auto' && script === 'Latin' && l !== 'en' ? ENGLISH_PRIOR : 1)
    // a few letters say almost nothing statistically ("egeh" fits fine): there only real words count.
    // words only count at all when the text is actually split into words
    // ja/zh don't put spaces between words, so there only the character model counts;
    // run-on Latin/Cyrillic text gets split into words inside wordShare, so words count there too
    let proven = -1
    const proof = () => (proven < 0 ? (proven = Math.max(0, Math.min(1, evidence(text, 'en') / letters / 0.55))) : proven)
    const mix = (l: ModelLang, fit: number, share: number) => {
      const words = Math.min(1, share / 0.6)
      // most of what gets pasted is English: other Latin-script languages need to be clearly better
      // the letter patterns come from film dialogue: "Cupcakes await hungry visitors" is as English as "I know what
      // you mean" and gets half of it for that. What its words prove (evidence.ts) is the other half
      if (l === 'en' && tokens >= 4 && letters >= 12 && share > 0.5) fit = 0.5 * fit + 0.5 * proof()
      return prior(l) * (MODELS[l].n === 2 ? fit : letters < 12 ? 0.85 * share + 0.15 * fit : tokens >= 3 ? 0.6 * fit + 0.4 * words : 0.5 * fit + 0.5 * words)
    }
    const fits = pool.map((l) => ({ l, fit: fitTo01(quadFitness(text, l, az), l) }))
    if (fits.length > 1) fits.sort((x, y) => mix(y.l, y.fit, 1) - mix(x.l, x.fit, 1))
    for (const { l, fit } of fits) {
      // even all-real words couldn't lift this language past the best one: don't look its words up
      if (mix(l, fit, 1) <= best) continue
      // letters no language would put together: a chance "an" or "is" between them is no evidence, and
      // looking for words in them is where the time went
      const s = mix(l, fit, letters >= 16 && fit < 0.02 ? 0 : wordShare(text, l))
      if (s > best) {
        best = s
        lang = l
      }
    }
    base = best
  } else if (script) {
    // scripts without a model (Greek, Hebrew, Thai…): random bytes almost never decode to them cleanly
    base = 0.85
    lang = null
  } else {
    base = 0.2
  }

  let score = base * purity ** 2
  score *= Math.max(0, 1 - (5 * bad) / len)
  // prose has a little punctuation, not & ( ~ { | ^ soup, and puts it around words, not inside them ("X))e")
  score *= Math.max(0, 1 - (4 * (symbols + misplaced(text))) / len)
  // a lot of digits mixed into letters smells like hex/base64, not prose. Numbers on their own ("before 10 pm",
  // "9:45", "gate 12") are how people write
  const mixed = digits ? (text.match(/[\p{L}\p{N}]+/gu) ?? []).reduce((n, w) => n + (/\p{L}/u.test(w) ? (w.match(/\p{N}/gu) ?? []).length : 0), 0) : 0
  const digitShare = (mixed + 0.25 * (digits - mixed)) / Math.max(1, letters + digits)
  if (digitShare > 0.15) score *= Math.max(0.1, 1 - (digitShare - 0.15) * 2)
  // sentences don't start with the punctuation that ends them, or end with the kind that opens them
  // ("?where did you" / "¿Dónde"…¿): the tell of right words in the wrong order
  const trimmed = text.trim()
  if (/^[.,;:!?]/.test(trimmed)) score *= 0.88
  if (/[¿¡]$/.test(trimmed)) score *= 0.88
  // "sleep. to go and this reading Stop": a sentence that ends in the middle and goes on in small letters
  if (/(?:\p{L}{3}|\d)[.!?] +\p{Ll}|\p{L}{3}[.!?] +\d/u.test(trimmed)) score *= /[.!?]["')]*$/.test(trimmed) ? 0.92 : 0.8
  // English words in an order English uses: real words shuffled read as well as a sentence to everything above; this is
  // the part that sees order (5+ words, so short phrases aren't judged on two pairs). An ordinary sentence pays next to
  // nothing, a shuffled one about a tenth
  if (lang === 'en' && (text.match(/[a-z]+/gi) ?? []).length >= 5) score *= Math.max(0.7, 1 + 0.45 * Math.min(0, (togetherness(text) ?? 0) + 0.08))
  // too few letters to judge
  if (letters < 3) score = Math.min(score, 0.5)
  // "thethethe…": a key fitted to junk makes the same few quadgrams over and over; prose doesn't
  if (models) score *= repetitionFactor(text) * spelledOutFactor(text) * (models.some((l) => MODELS[l].n === 4) ? varietyFactor(text) : 1)
  // long latin/cyrillic run with no spaces is plausible but less sure than spaced text
  if (models && lang && MODELS[lang as ModelLang].n === 4 && letters > 25 && spaces === 0) score *= 0.9
  const sanity = charSanity(text)
  score *= sanity
  // "lvl352", "user_07": the digits above count against prose, but a tag is not prose
  const tag = tagShape(trimmed)
  score = Math.max(score, tag * sanity)
  // clean characters that a person could have typed: what lets a common exact decode be lifted (prior.ts)
  const typed = sanity >= 0.9 && (tag > 0 || score >= 0.3) ? sanity : 0

  return { score: Math.max(0, Math.min(1, score)), script, lang, typed }
}

// the letters each script's languages actually use: every letter in their word lists
const ALPHABETS = new Map<string, Set<string>>()
for (const [script, langs] of Object.entries(BY_SCRIPT)) {
  if (langs.some((l) => MODELS[l].n === 2)) continue
  const n = new Set<string>()
  for (const l of langs) for (const w of MODELS[l].words) for (const c of w) n.add(c)
  ALPHABETS.set(script, new Set(n.keys()))
}
const scriptCache = new Map<string, string | null>()
const scriptOf = (c: string): string | null => {
  let sc = scriptCache.get(c)
  if (sc === undefined) {
    sc = null
    for (const [name, re] of SCRIPTS)
      if (re.test(c)) {
        sc = name === 'Kana' ? 'Han' : name
        break
      }
    scriptCache.set(c, sc)
  }
  return sc
}

const OPEN = /^["'“‘„«(\[¿¡]+/u
const CLOSE = /["'”’“»)\].,!?;:…،؟。、！？」・]+$/u
/** Capitals in the middle of a word that no name or brand explains. */
export const oddCapitals = (w: string): boolean =>
  /\p{Ll}\p{Lu}|\p{Lu}{2}\p{Ll}/u.test(w) && !/^(?:\p{Ll}{1,2}|\p{Lu}\p{Ll}{1,3})\p{Lu}\p{Ll}+$|^\p{Lu}{2,4}s$/u.test(w)
/** How many of a text's ordinary punctuation marks stand where nobody puts them. Quotes and brackets open in
 *  front of a word and close behind it, in pairs; full stops and commas come after it. Inside a word only an
 *  apostrophe or a hyphen lives ("don't", "e-mail"), or the dots and slashes of a.m., 5:30 and example.com.
 *  "X))e" has two, "red \"hair." one (the quote never closes), "(see below)" none. */
export function misplaced(text: string): number {
  let n = 0
  for (const token of text.split(/\s+/)) {
    if (!token || /^(?:\p{L}+|\p{N}+)[.,!?;:]?$/u.test(token)) continue
    // "missing4", "4sleep" in the middle of a sentence ("3rd", "5pm" and "B2" are how people write)
    if (/\s/.test(text) && /^["'(]*(?:\p{Ll}{3,}\d|\d\p{Ll}{4,})["').,!?;:]*$/u.test(token)) n++
    if (/^[\p{L}\p{N}]+[.,!?;:]?$/u.test(token)) continue
    if (/^\P{L}+$/u.test(token) && !/\d/.test(token)) {
      // marks on their own: a dash, "..." or "&" is normal, ")(" isn't
      if (!/^(?:[-–—&+…]|\.{2,3}|--)$/.test(token)) n += (token.match(PUNCT_G) ?? []).length
      continue
    }
    const front = token.match(OPEN)?.[0] ?? ''
    const rest = token.slice(front.length)
    const back = rest.match(CLOSE)?.[0] ?? ''
    const core = rest.slice(0, rest.length - back.length)
    for (let i = 0; i < core.length; i++) {
      const c = core[i]
      if (!PUNCT.test(c)) continue
      const between = i > 0 && i < core.length - 1 && /[\p{L}\p{N}]/u.test(core[i - 1]) && /[\p{L}\p{N}]/u.test(core[i + 1])
      if (between && /['’.\-–—:,]/.test(c)) continue
      if (/[:;,.?!]/.test(c) && /[/=&?]/.test(token)) continue // a link
      n++
    }
    // "word,.;": a pile of different closers
    if (new Set(back.replace(/["'”’“»)\]]/g, '')).size > 2) n++
  }
  // capitals start words or fill them ("iPhone", "McKay", "DVDs" and the like aside): "MOTHERl" and "sEcret" are junk
  for (const w of text.match(/\p{L}{3,}/gu) ?? []) if (oddCapitals(w)) n++
  // brackets and double quotes come in pairs
  const count = (re: RegExp) => (text.match(re) ?? []).length
  n += Math.abs(count(/\(/g) - count(/\)/g)) + Math.abs(count(/\[/g) - count(/\]/g)) + (count(/"/g) % 2)
  return n
}

/** 0..1, how clean the characters are, words aside. Bytes read in the wrong charset and junk letters come out
 *  as scripts mixed inside one word, letters no language of that script uses ("иЎ“": Ў is Belarusian, not
 *  Russian or Ukrainian), private-use or unassigned codepoints, and punctuation glued between letters or piled
 *  up. Real Ukrainian, Japanese or French uses its own letters and stays at 1. */
export function charSanity(text: string): number {
  let f = 1
  let letters = 0
  let alien = 0
  for (const token of text.split(/\s+/)) {
    const scripts = new Set<string>()
    for (const c of token) {
      if (!isLetter.test(c)) continue
      letters++
      const sc = scriptOf(c)
      if (sc) scripts.add(sc)
      const abc = sc ? ALPHABETS.get(sc) : undefined
      if (abc && !abc.has(c.toLowerCase())) alien++
    }
    if (scripts.size > 1) f *= 0.4
  }
  if (letters) f *= Math.max(0, 1 - (2 * alien) / letters)
  const rare = (text.match(/[\p{Co}\p{Cn}\p{Cs}]/gu) ?? []).length
  f *= Math.max(0, 1 - (5 * rare) / Math.max(1, [...text].length))
  // "и“к", "a»b": quotes and brackets don't sit between two letters; "don't", "e-mail", "a.m.", "?next=" do
  const glued = (text.match(/\p{L}[«»„“”"()\[\]{}…¿¡]\p{L}/gu) ?? []).length
  // three or more different marks in a row ("“»,"), but not "...", "?!", "!!!" or '."'
  const piles = (text.match(/[^\p{L}\p{N}\s]{3,}/gu) ?? []).filter((p) => new Set(p).size > 2).length
  f *= 0.7 ** (glued + piles)
  return f
}

// what people put in front of numbers without it being a word
const TAG_WORDS = new Set(['lvl', 'lv', 'hp', 'mp', 'xp', 'id', 'ver', 'pin', 'pos', 'num', 'ch', 'ep', 'vol', 'fps', 'dlc', 'npc', 'pvp', 'usr', 'admin', 'dev', 'tmp', 'img', 'px'])

/** A short letters-and-digits token in the shape people give tags, usernames, versions and codes ("lvl352",
 *  "hp100", "room42", "v1.2.3", "user_07"): 0.85 when its longer letter runs are dictionary words, 0.5 when
 *  they are only short (≤ 4 letters, abbreviation-sized), 0 when it isn't that shape. Shape only, no word list
 *  of tags: every letter run keeps one case (lower, UPPER or Capitalized), letters and digits swap at most
 *  three times inside a short piece, twice in a longer one ("a1b2c3" and hex like "6c766c" swap all the time), and a run of 5+ letters must be a
 *  word. Random bytes and Base64 soup almost never come out this tidy. */
export function tagShape(text: string): number {
  if (text.length < 2 || text.length > 24 || !/^[A-Za-z0-9]+(?:[._\-][A-Za-z0-9]+)*$/.test(text)) return 0
  if (!/\d/.test(text) || !/[a-z]/i.test(text)) return 0
  let swaps = 0
  for (const piece of text.split(/[._\-]/)) swaps += (piece.match(/[a-z]+|\d+/gi) ?? []).length - 1
  if (swaps > (text.length <= 6 ? 3 : 2)) return 0
  let words = true
  for (const run of text.match(/[a-z]+/gi) ?? []) {
    if (!/^(?:[a-z]+|[A-Z]+|[A-Z][a-z]+)$/.test(run)) return 0
    const w = run.toLowerCase()
    const real = TAG_WORDS.has(w) || wordHit(w, 'en') === 1 || (w.length >= 4 && BIG_EN.has(w))
    if (!real && w.length > 4) return 0
    if (!real || (w.length < 3 && !TAG_WORDS.has(w))) words = false
  }
  // "level99", not "99level": the number comes last, unless it is a "3rd" or a "2x"
  return words ? (/^\d+[a-z]{3,}$/i.test(text) ? 0.7 : 0.85) : 0.5
}

/** Run-on text ("thecatknockedaglass") with spaces put back where the dictionary finds words, so a
 *  judge that reads text as written isn't put off by the missing spaces. Unchanged when the split is poor. */
export function spaceOut(text: string, lang: ModelLang = 'en'): string {
  if (lang === 'ja' || lang === 'zh' || lang === 'ko') return text
  return text.replace(/\p{L}{12,}/gu, (run) => {
    const { words, covered } = segment(run.toLowerCase(), lang)
    if (covered < 0.85 || words.join('').length !== run.length) return run
    let i = 0
    return words.map((w) => run.slice(i, (i += w.length))).join(' ')
  })
}
