import { memo } from 'react'
import { formatTimeBasedOnYear } from '@/shared/utils/format-date'

export const FormatTimeBasedOnYear = memo<{ date: string | number | Date }>(
  function FormatTimeBasedOnYear({ date }) {
    return <>{formatTimeBasedOnYear(date)}</>
  }
)
