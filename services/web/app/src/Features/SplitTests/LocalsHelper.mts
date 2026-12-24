type Locals = {
  splitTestVariants?: Record<string, string>
  splitTestInfo?: Record<string, unknown>
}

function setSplitTestVariant(
  locals: Locals,
  splitTestName: string,
  variant: string
) {
  if (!locals.splitTestVariants) {
    locals.splitTestVariants = {}
  }
  locals.splitTestVariants[splitTestName] = variant
}

function setSplitTestInfo(
  locals: Locals,
  splitTestName: string,
  info: Record<string, unknown>
) {
  if (!locals.splitTestInfo) {
    locals.splitTestInfo = {}
  }
  locals.splitTestInfo[splitTestName] = info
}

export default {
  setSplitTestVariant,
  setSplitTestInfo,
}
