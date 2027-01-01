import { defaultBaseSortFn, matchSorter } from 'match-sorter'

type Ranked<T> = { item: T; score: number }

// The score is match-sorter's ranking tier, so it is comparable across sources
export function rankByQuery<T>(
  items: readonly T[],
  query: string,
  keys: ((item: T) => string)[]
): Ranked<T>[] {
  return matchSorter(
    items.map(item => ({ item, score: 0 })),
    query,
    {
      keys: keys.map(key => (ranked: Ranked<T>) => key(ranked.item)),
      sorter: matches =>
        matches
          .sort(
            (a, b) =>
              b.rank - a.rank ||
              a.keyIndex - b.keyIndex ||
              defaultBaseSortFn(a, b)
          )
          .map(match => ({
            ...match,
            item: { ...match.item, score: match.rank },
          })),
    }
  )
}
