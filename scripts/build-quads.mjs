// Pack an English quadgram count list ("TION 13168375" per line, e.g. the practicalcryptography.com
// english_quadgrams.txt) into src/engine/data/en-quads.json: log10 probabilities for all 26⁴ quadgrams,
// one byte each, base64. Usage: node scripts/build-quads.mjs path/to/english_quadgrams.txt
import { readFileSync, writeFileSync } from 'node:fs'

const N = 26
const counts = new Float64Array(N ** 4)
let total = 0
for (const line of readFileSync(process.argv[2], 'utf8').split('\n')) {
  const m = line.trim().match(/^([A-Za-z]{4})\s+(\d+)$/)
  if (!m) continue
  const q = m[1].toLowerCase()
  const i = [...q].reduce((n, c) => n * N + (c.charCodeAt(0) - 97), 0)
  counts[i] += Number(m[2])
  total += Number(m[2])
}
// unseen quadgrams get a tenth of a single sighting
const floor = Math.log10(0.1 / total)
const logs = Array.from(counts, (c) => (c > 0 ? Math.log10(c / total) : floor))
const max = logs.reduce((a, b) => (b > a ? b : a), -Infinity)
const bytes = Buffer.from(logs.map((v) => Math.round(((v - floor) / (max - floor)) * 255)))
writeFileSync('src/engine/data/en-quads.json', JSON.stringify({ min: floor, max, n: N, data: bytes.toString('base64') }))
console.log(`packed ${counts.reduce((n, c) => n + (c > 0 ? 1 : 0), 0)} seen quadgrams of ${N ** 4}, floor ${floor.toFixed(2)}, max ${max.toFixed(2)}`)
