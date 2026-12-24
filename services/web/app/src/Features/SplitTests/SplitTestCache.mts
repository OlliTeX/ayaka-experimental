import Metrics from '@overleaf/metrics'
import SplitTestManager from './SplitTestManager.mts'
import type { SplitTestObject } from './types.d.ts'
import { CacheLoader } from 'cache-flow'

type SplitTestCacheValue = Map<string, SplitTestObject>

class SplitTestCache extends CacheLoader<string, SplitTestCacheValue> {
  constructor() {
    super('split-test', {
      expirationTime: 60, // 1min in seconds
    })
  }

  async load(): Promise<SplitTestCacheValue> {
    Metrics.inc('split_test_get_split_test_from_mongo', 1, {})
    const splitTests = await SplitTestManager.getRuntimeTests()
    return new Map(splitTests.map(splitTest => [splitTest.name, splitTest]))
  }

  serialize(value: SplitTestCacheValue): SplitTestCacheValue {
    return value
  }

  deserialize(value: unknown): SplitTestCacheValue {
    return value as SplitTestCacheValue
  }
}

export default new SplitTestCache()
