// Builds src/engine/data/en-big.json: ~100k real English words of 4+ letters, most common first, on top of
// the 8k in langs.json. Real = in dwyl/english-words (words_alpha.txt); order and the cut from how often
// FrequencyWords' 2018 subtitle counts (en_full.txt) see them (3+ times).
// node scripts/build-dict.mjs <dir with en_full.txt and words_alpha.txt>
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = process.argv[2]
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const real = new Set(readFileSync(join(dir, 'words_alpha.txt'), 'utf8').split(/\r?\n/))
const have = new Set(JSON.parse(readFileSync(join(root, 'src/engine/data/langs.json'), 'utf8')).en.words)
const words = readFileSync(join(dir, 'en_full.txt'), 'utf8')
  .split('\n')
  .map((l) => l.split(' '))
  .filter(([w, c]) => /^[a-z]{4,}$/.test(w) && +c >= 3 && real.has(w) && !have.has(w))
  .map(([w]) => w)
writeFileSync(join(root, 'src/engine/data/en-big.json'), JSON.stringify(words))
console.log(`${words.length} words`)
