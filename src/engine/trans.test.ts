// M8 attack pile: rail fence, scytale, columnar with a key, skip; controls that must stay as they are.
import { expect, test } from 'vitest'
import { search } from './search'

const rail = (t: string, rails: number) => {
  const rows: string[] = Array(rails).fill('')
  let r = 0, d = 1
  for (const c of t) { rows[r] += c; if (r + d < 0 || r + d >= rails) d = -d; r += d }
  return rows.join('')
}
const columnar = (t: string, key: number[]) => {
  const cols = key.length
  const grid: string[] = Array(cols).fill('')
  ;[...t].forEach((c, i) => (grid[i % cols] += c))
  // key[r] = which column is read r-th
  return key.map((c) => grid[c]).join('')
}
const skipEnc = (t: string, k: number) => { const n = t.length; const out = Array(n); for (let i = 0; i < n; i++) out[(i * k) % n] = t[i]; return out.join('') }

const S1 = 'The delivery van got stuck behind a tractor for almost an hour this morning.'
const S2 = 'meetmebehindthelibraryatsixandbringthemapwithyou'
const S3 = 'Please water the tomatoes while I am away, but not the cactus.'
const cases: [string, string, string][] = [
  ['rail fence 3', rail(S1, 3), S1],
  ['rail fence 5 letters', rail(S2, 5), S2],
  ['scytale 6', columnar(S2, [0, 1, 2, 3, 4, 5]), S2],
  ['columnar 5 keyed', columnar(S2, [2, 0, 4, 1, 3]), S2],
  ['columnar 4 keyed with spaces', columnar(S3, [3, 1, 0, 2]), S3],
  ['skip 7', skipEnc(S1, 7), S1],
]
const CONTROLS = [S1, S3, 'Running late, save me a seat!', 'qzxkvjwpmfhgtlnbrdsc wpxl']

test('transpositions come back exactly; controls stay', async () => {
  let ok = 0
  for (const [name, input, want] of cases) {
    const r = await search(input, { lang: 'auto', budgetMs: 2500, maxDepth: 4, deep: false })
    const top = r.candidates[0]
    const good = top.text === want
    if (good) ok++
    expect.soft(top.text, name).toBe(want)
    console.log(`${good ? 'OK  ' : 'MISS'} ${name.padEnd(30)} ${top.local.toFixed(2)} ${top.chain.map((s) => s.label + (s.detail ? `[${s.detail.slice(0, 40)}]` : '')).join('→')} :: ${JSON.stringify(top.text.slice(0, 50))}`)
  }
  console.log(`decoded ${ok}/${cases.length}`)
  for (const c of CONTROLS) {
    const r = await search(c, { lang: 'auto', budgetMs: 2500, maxDepth: 4, deep: false })
    const top = r.candidates[0]
    if (top.chain.length) expect.soft(top.local, c).toBeLessThan(0.65)
    else expect.soft(top.text).toBe(c)
    console.log(`CTRL ${top.chain.length ? 'CHANGED' : 'kept   '} ${top.local.toFixed(2)} ${top.chain.map((s) => s.label).join('→')} :: ${JSON.stringify(top.text.slice(0, 50))}`)
  }
}, 600000)
