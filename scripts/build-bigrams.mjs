// Builds src/engine/data/en-bigrams.json: { pairs, words }. pairs = the 200k most common English word pairs
// with how likely the second word is after the first, as "w1 w2 n", n = round(10 · log10 P(w2 | w1)); words =
// the 60k most common words as "w n", n = round(10 · log10 P(w)), for backing off on pairs not in the list. Counts are Peter Norvig's
// Google web counts as shipped by grantjenks/python-wordsegment (bigrams.txt, unigrams.txt).
// node scripts/build-bigrams.mjs <dir with bigrams.txt and unigrams.txt>
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = process.argv[2]
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const rows = (f) => readFileSync(join(dir, f), 'utf8').split('\n').map((l) => l.split('\t')).filter(([, c]) => c)
const uni = new Map(rows('unigrams.txt').map(([w, c]) => [w, +c]))
const out = rows('bigrams.txt')
  .filter(([p]) => /^[a-z]+ [a-z]+$/.test(p) && uni.has(p.split(' ')[0]))
  .sort((a, b) => +b[1] - +a[1])
  .slice(0, 200000)
  .map(([p, c]) => `${p} ${Math.round(10 * Math.log10(+c / uni.get(p.split(' ')[0])))}`)
// how likely each word is to start a sentence: "<s> w" rows over all of them
const starts = rows('bigrams.txt').filter(([p]) => /^<s> [a-z]+$/.test(p))
const startTotal = starts.reduce((a, [, c]) => a + +c, 0)
for (const [p, c] of starts.sort((a, b) => +b[1] - +a[1]).slice(0, 8000)) out.push(`${p} ${Math.round(10 * Math.log10(+c / startTotal))}`)
const total = [...uni.values()].reduce((a, b) => a + b, 0)
const words = [...uni.entries()]
  .filter(([w]) => /^[a-z]+$/.test(w))
  .sort((a, b) => b[1] - a[1])
  .slice(0, 60000)
  .map(([w, c]) => `${w} ${Math.round(10 * Math.log10(c / total))}`)
writeFileSync(join(root, 'src/engine/data/en-bigrams.json'), JSON.stringify({ pairs: out, words }))
console.log(`${out.length} pairs, ${words.length} words`)
