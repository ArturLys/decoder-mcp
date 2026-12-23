// Builds src/engine/data/langs.json from hermitdave/FrequencyWords 50k lists:
// the top common words per language and a letter n-gram model (quadgrams; character pairs for ja/zh/ko).
//   node scripts/build-lang.mjs <dir-with-en.txt-uk.txt-...>
// Lists: https://github.com/hermitdave/FrequencyWords/tree/master/content/2018
// (ja.txt is from content/2016, zh.txt is zh_cn)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
if (!dir) throw new Error('usage: node scripts/build-lang.mjs <dir>')

const LANGS = {
  en: /^[a-z']+$/,
  de: /^[a-zäöüß]+$/,
  fr: /^[a-zàâæçéèêëîïôœùûüÿ']+$/,
  es: /^[a-záéíñóúü]+$/,
  uk: /^[а-щьюяґєії']+$/,
  ru: /^[а-яё]+$/,
  ar: /^[ء-ي]+$/,
  ja: /^[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}ー]+$/u,
  zh: /^\p{Script=Han}+$/u,
  ko: /^\p{Script=Hangul}+$/u,
}
// syllable/character scripts: pairs already say a lot, and quadruples would be far too sparse
const PAIRS = new Set(['ja', 'zh', 'ko'])
const WORDS = 8000
const QUADS = 20000
const PAIR_COUNT = 15000
const STREAM = 8_000_000
// n-grams seen fewer times than this are sampling noise
const MIN_COUNT = 3

// seeded rng so rebuilds are reproducible
let seed = 42
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)

const out = {}
for (const [lang, ok] of Object.entries(LANGS)) {
  const rows = readFileSync(join(dir, `${lang === 'zh' ? 'zh_cn' : lang}.txt`), 'utf8')
    .split('\n')
    .map((l) => l.trim().split(' '))
    .filter(([w, c]) => w && c && ok.test(w.toLowerCase()))
    .map(([w, c]) => [w.toLowerCase().replace(/'/g, ''), +c])
    .filter(([w]) => w.length > 0)

  const words = [...new Set(rows.map(([w]) => w))].slice(0, WORDS)

  // sample a word stream by frequency, letters only, so n-grams cross word gaps
  const total = rows.reduce((s, [, c]) => s + c, 0)
  const cum = []
  let acc = 0
  for (const [, c] of rows) cum.push((acc += c))
  const pick = () => {
    const r = rand() * total
    let lo = 0
    let hi = cum.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cum[mid] < r) lo = mid + 1
      else hi = mid
    }
    return rows[lo][0]
  }
  let stream = ''
  while (stream.length < STREAM) stream += pick()

  const chars = [...stream]
  const size = PAIRS.has(lang) ? 2 : 4
  const counts = new Map()
  for (let i = 0; i + size <= chars.length; i++) {
    const q = chars.slice(i, i + size).join('')
    counts.set(q, (counts.get(q) || 0) + 1)
  }
  const n = chars.length - size + 1
  const top = [...counts]
    .filter(([, c]) => c >= MIN_COUNT)
    .sort((a, b) => b[1] - a[1])
    .slice(0, size === 2 ? PAIR_COUNT : QUADS)
  const quads = {}
  for (const [q, c] of top) quads[q] = +Math.log10(c / n).toFixed(3)
  // unseen quadgrams score a little below the rarest one we kept
  const floor = +(Math.log10(top[top.length - 1][1] / n) - 0.7).toFixed(3)

  // calibrate on this language itself: mean n-gram score of real-ish text (windows of the word stream)
  // vs. random letters of its own alphabet. The scorer maps lo..hi to 0..1.
  const alphabet = [...new Set(chars)]
  const fitness = (cs) => {
    let sum = 0
    for (let i = 0; i + size <= cs.length; i++) sum += quads[cs.slice(i, i + size).join('')] ?? floor
    return sum / (cs.length - size + 1)
  }
  const pct = (xs, p) => xs.sort((a, b) => a - b)[Math.floor(xs.length * p)]
  const W = size === 2 ? 12 : 40
  const real = []
  const junk = []
  for (let k = 0; k < 400; k++) {
    const at = Math.floor(rand() * (chars.length - W))
    real.push(fitness(chars.slice(at, at + W)))
    junk.push(fitness(Array.from({ length: W }, () => alphabet[Math.floor(rand() * alphabet.length)])))
  }
  // 0 sits above nearly all junk, 1 below most real text
  const calib = [+pct(junk, 0.9).toFixed(3), +pct(real, 0.3).toFixed(3)]

  out[lang] = { n: size, words, quads, floor, calib }
  console.log(lang, words.length, 'words', top.length, 'grams, floor', floor, 'calib', calib.join('..'))
}

mkdirSync('src/engine/data', { recursive: true })
writeFileSync('src/engine/data/langs.json', JSON.stringify(out))
