// The word somebody expects, tried off the page's thread. Only fits better than chance come back.
import { crib, type Drag } from './bench'

export interface BenchAsk { id: number; input: string; word: string }
export interface BenchReply { id: number; hits: Drag[] }

self.onmessage = (e: MessageEvent<BenchAsk>) => {
  const { id, input, word } = e.data
  self.postMessage({ id, hits: crib(input, word, '', 5).filter((h) => h.worth >= 2).slice(0, 3) } satisfies BenchReply)
}
