import { describe, expect, it } from 'vitest'
import { settingsForSeconds } from './budget'
import { decode } from './decode'
import { search } from './search'
import { ungrouped } from './text'

const az = 'abcdefghijklmnopqrstuvwxyz'
const only = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '')
const on = (f: (c: number, i: number) => number) => (s: string) => [...only(s)].map((c, i) => az[(((f(az.indexOf(c), i) % 26) + 26) % 26)]).join('')
const back = (s: string) => [...only(s)].reverse().join('')
const atbash = on((c) => 25 - c)
const fives = (s: string, n = 5) => s.toUpperCase().match(new RegExp(`.{1,${n}}`, 'g'))!.join(' ')

describe('letters cut into groups', () => {
  it.each([
    ['his', 'meet at the north gate', 'VGZTS GILMV SGGZG VVN'],
    ['atbash', 'the train leaves at nine tonight', fives(atbash('the train leaves at nine tonight'))],
    ['caesar in fours', 'bring the blue folder to the office', fives(on((c) => c + 7)('bring the blue folder to the office'), 4)],
    ['reversed', 'the key is under the flower pot', fives(back('the key is under the flower pot'))],
    ['reversed caesar', 'wait for me behind the old church', fives(back(on((c) => c + 3)('wait for me behind the old church')))],
    ['vigenere', 'the money is hidden in the garden under the apple tree', fives(on((c, i) => c + az.indexOf('lemon'[i % 5]))('the money is hidden in the garden under the apple tree'))],
  ])('%s', async (_, plain, code) => {
    const r = await search(code, { lang: 'auto', budgetMs: 3000, maxDepth: 3, deep: false })
    expect(only(r.candidates[0].text)).toBe(only(plain))
    expect(r.candidates[0].margin).toBeGreaterThan(4)
  })
  it('leaves words alone', () => {
    expect(ungrouped('Wkh txlfn eurzq ira')).toBeNull()
    expect(ungrouped('hello world')).toBeNull()
  })
  it('real words of one length keep their spaces', async () => {
    const r = await search('Phhw Pdub Qhdu Iruw', { lang: 'auto', budgetMs: 1500, maxDepth: 3, deep: false })
    expect(r.candidates.slice(0, 3).map((c) => c.text)).toContain('Meet Mary Near Fort')
  })
})

it('the sentence everybody tries first is simply decoded', async () => {
  const s = settingsForSeconds(1)
  s.instinct.enabled = s.gemini.enabled = s.gemini.batch = false
  const r = await decode('Wkh txlfn eurzq ira mxpsv ryhu wkh odcb grj', 'auto', s, () => {})
  expect([r.results[0].text, r.confident]).toEqual(['The quick brown fox jumps over the lazy dog', true])
})
