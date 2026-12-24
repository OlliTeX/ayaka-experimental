import _ from 'lodash'
import type { ISplitTest } from '../../models/SplitTest.mts'
import type { SplitTestVariant } from './types.d.ts'

// Generic over the containing document: accepts both hydrated Mongoose
// documents (SplitTestDoc, whose version elements are subdocuments with
// .toObject()) and plain .toObject()/.lean() results (SplitTestObject).
function getHighestVersion<T extends Pick<ISplitTest, 'versions'>>(
  splitTest: T | undefined
): T['versions'][number] | undefined {
  if (splitTest?.versions?.length) {
    return _.maxBy(splitTest.versions, 'versionNumber')
  } else {
    return undefined
  }
}

function getVersion<T extends Pick<ISplitTest, 'versions'>>(
  splitTest: T,
  versionNumber: number
): T['versions'][number] | undefined {
  return splitTest.versions?.find(
    version => version.versionNumber === versionNumber
  )
}

function isExperimentFull(variant: SplitTestVariant) {
  const { userLimit, userCount } = variant
  if (typeof userLimit === 'number') {
    const currentCount = userCount ?? 0
    return currentCount >= userLimit
  }
  return false
}

export default {
  getHighestVersion,
  getVersion,
  isExperimentFull,
}
