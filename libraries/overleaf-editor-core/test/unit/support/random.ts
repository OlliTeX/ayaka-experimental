//
// Randomised testing helpers from OT.js:
// https://github.com/Operational-Transformation/ot.js/blob/
//   8873b7e28e83f9adbf6c3a28ec639c9151a838ae/test/helpers.js
//
import type { CommentRawData } from '../../../lib/types.ts'

function randomInt(n: number): number {
  return Math.floor(Math.random() * n)
}

function randomString(n: number, newLine = true): string {
  let str = ''
  while (n--) {
    if (newLine && Math.random() < 0.15) {
      str += '\n'
    } else {
      const chr = randomInt(26) + 97
      str += String.fromCharCode(chr)
    }
  }
  return str
}

function randomElement<const T>(arr: readonly T[]): T {
  return arr[randomInt(arr.length)]
}

function randomTest(numTrials: number, test: () => void): () => void {
  return function () {
    while (numTrials--) test()
  }
}

function randomSubset<T>(arr: readonly T[]): T[] {
  const n = randomInt(arr.length)
  const subset: T[] = []
  const indices: number[] = []
  for (let i = 0; i < arr.length; i++) indices.push(i)
  for (let i = 0; i < n; i++) {
    const index = randomInt(indices.length)
    subset.push(arr[indices[index]])
    indices.splice(index, 1)
  }
  return subset
}

function randomComments(number: number): {
  ids: string[]
  comments: CommentRawData[]
} {
  const ids = new Set<string>()
  const comments: CommentRawData[] = []
  while (comments.length < number) {
    const id = randomString(10, false)
    if (!ids.has(id)) {
      comments.push({ id, ranges: [], resolved: false })
      ids.add(id)
    }
  }
  return { ids: Array.from(ids), comments }
}

export const int = randomInt
export const string = randomString
export const element = randomElement
export const test = randomTest
export const comments = randomComments
export const subset = randomSubset
