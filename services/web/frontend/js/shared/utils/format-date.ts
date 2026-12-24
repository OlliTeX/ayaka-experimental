import moment from 'moment'

moment.updateLocale('en', {
  calendar: {
    lastDay: '[Yesterday]',
    sameDay: '[Today]',
    nextDay: '[Tomorrow]',
    lastWeek: 'ddd, Do MMM YY',
    nextWeek: 'ddd, Do MMM YY',
    sameElse: 'ddd, Do MMM YY',
  },
})

/**
 * Generic moment wrapper. Prefer one of the fixed-format helpers below;
 * only pass a custom format when none of them fits.
 */
export function formatTime(
  date: moment.MomentInput,
  format = 'h:mm a',
  utc = false
) {
  const momentDate = utc ? moment.utc(date) : moment(date)
  return momentDate.format(format)
}

/** Calendar-relative date, e.g. `Today`, `Yesterday`, `Wed, 3rd Jan 24` */
export function relativeDate(date: moment.MomentInput) {
  return moment(date).calendar()
}

/** UTC date, e.g. `February 20th, 2025`. Returns null for missing dates. */
export function formatUtcDate(date: string | null | undefined) {
  if (!date) {
    return null
  }
  return formatTime(date, 'MMMM Do, YYYY', true)
}

/** UTC datetime, e.g. `February 20th, 2025 12:00 PM UTC`. Returns null for missing dates. */
export function formatUtcDateTime(date: string | null | undefined) {
  if (!date) {
    return null
  }
  return formatTime(date, 'MMMM Do, YYYY h:mm A [UTC]', true)
}

/** Local datetime; includes the year only when the date is >1 year in the past, e.g. `3 January 2024, 2:30 pm` or `3 January, 2:30 pm`. `short` abbreviates the month, e.g. `3 Jan, 2:30 pm` */
export function formatTimeBasedOnYear(
  date: moment.MomentInput,
  { short = false }: { short?: boolean } = {}
) {
  const currentDate = moment()
  const month = short ? 'MMM' : 'MMMM'

  return currentDate.diff(date, 'years') > 0
    ? formatTime(date, `D ${month} YYYY, h:mm a`)
    : formatTime(date, `D ${month}, h:mm a`)
}

/** Local datetime, e.g. `3rd Jan 2024, 2:30 pm`. Returns `N/A` for missing dates. */
export function formatDate(date: moment.MomentInput, format?: string) {
  if (!date) return 'N/A'
  if (format == null) {
    format = 'Do MMM YYYY, h:mm a'
  }
  return moment(date).format(format)
}

/** Relative time, e.g. `3 days ago` */
export function fromNowDate(date: moment.MomentInput | string) {
  return moment(date).fromNow()
}

/** Local datetime with seconds and offset, e.g. `3 Jan 2024, 14:30:00 +01:00`. Returns `N/A` for missing dates. */
export function formatLocalDate(date: moment.MomentInput) {
  if (date) {
    return moment(date).format('D MMM YYYY, HH:mm:ss Z')
  } else {
    return 'N/A'
  }
}
