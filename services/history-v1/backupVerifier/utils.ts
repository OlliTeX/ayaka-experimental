import { ObjectId } from 'mongodb'
import Settings from '@overleaf/settings'

export const RPO = Settings.backupRPOInMS

export function objectIdFromDate(time: Date): ObjectId {
  return ObjectId.createFromTime(time.getTime() / 1000)
}

/**
 * @param factor - Multiply RPO by this factor, default is 1
 */
export function getEndDateForRPO(factor: number = 1): Date {
  return new Date(Date.now() - RPO * factor)
}

/**
 * Creates a startDate, endDate pair that checks a period of time before the RPO horizon
 *
 * @param offset - How many seconds we should check
 */
export function getDatesBeforeRPO(offset: number): {
  endDate: Date
  startDate: Date
} {
  const now = new Date()
  const endDate = new Date(now.getTime() - RPO)
  return {
    endDate,
    startDate: new Date(endDate.getTime() - offset * 1000),
  }
}
