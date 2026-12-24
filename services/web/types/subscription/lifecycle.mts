import { z } from 'zod'
import moment from 'moment'

import {
  datetimeFromISOSchema,
  nullableDatetimeFromISOSchema,
} from '../datetime.mts'

// This module exports runtime code as well as types and is imported from both
// backend ESM and frontend TypeScript. Keep the .mts extension in imports so
// both toolchains resolve the same source file consistently.

// Tracks which lifecycle emails have been sent. Fields are
// optional — their presence means the email was sent; absence means it hasn't.
// The initial notification is sent before the deletion warnings at 45, 30, 14,
// 7, and 1 day before scheduled soft deletion.
const emailsSentSchema = z
  .object({
    initialNotification: nullableDatetimeFromISOSchema,
    day45DeletionWarning: nullableDatetimeFromISOSchema,
    day30DeletionWarning: nullableDatetimeFromISOSchema,
    day14DeletionWarning: nullableDatetimeFromISOSchema,
    day7DeletionWarning: nullableDatetimeFromISOSchema,
    day1DeletionWarning: nullableDatetimeFromISOSchema,
  })
  .superRefine((emailsSent, ctx) => {
    const fields = Object.keys(emailsSent) as (keyof typeof emailsSent)[]

    fields.forEach((currentField, i) => {
      const nextField = fields[i + 1]
      if (!nextField) return

      const currentValue = emailsSent[currentField]
      const nextValue = emailsSent[nextField]

      // If next warning was sent but current wasn't, that's a gap
      if (nextValue != null && currentValue == null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [currentField],
          message: `${String(currentField)} must be sent before ${String(nextField)}`,
        })
      }

      // If both are sent, current must be before or equal to next
      if (
        currentValue != null &&
        nextValue != null &&
        currentValue > nextValue
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [currentField],
          message: `${String(currentField)} must be sent before or at the same time as ${String(nextField)}`,
        })
      }
    })
  })

export type LifecycleEmailsSent = z.infer<typeof emailsSentSchema>

export const INITIAL_LIFECYCLE_EMAILS_SENT = {
  initialNotification: null,
  day45DeletionWarning: null,
  day30DeletionWarning: null,
  day14DeletionWarning: null,
  day7DeletionWarning: null,
  day1DeletionWarning: null,
}

export const lifecycleStateSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('active') }),
  z.object({ state: z.literal('restricted') }),
  z.object({
    state: z.literal('lapsed'),
    lapsedAt: datetimeFromISOSchema,
    scheduledForSoftDeletionAt: nullableDatetimeFromISOSchema,
    emailsSent: emailsSentSchema.default(INITIAL_LIFECYCLE_EMAILS_SENT),
  }),
])

export type LifecycleState = z.infer<typeof lifecycleStateSchema>

// This is ugly but it allows us to represent the fact that lifecycle state data coming from getMeta() is deserialized from JSON and thus arrives as ISO strings rather than Date objects, while still providing a convenient type for use within our codebase.
// Callers should pass this value through lifecycleStateSchema.safeParse() before treating date fields as Dates.
// We should consider parsing all data coming from getMeta() with zod schemas to ensure correct types,
// but for now is a work around.
export type LifecycleStateInput = z.input<typeof lifecycleStateSchema>

export function lifecycleInputFromFormData(
  formData: Record<string, unknown>
): LifecycleStateInput {
  const state = formData['lifecycle.state']
  const hasEmailsSent = state === 'lapsed'

  return {
    state,
    lapsedAt: formData['lifecycle.lapsedAt'],
    scheduledForSoftDeletionAt:
      formData['lifecycle.scheduledForSoftDeletionAt'],
    ...(hasEmailsSent && {
      emailsSent: {
        initialNotification:
          formData['lifecycle.emailsSent.initialNotification'],
        day45DeletionWarning:
          formData['lifecycle.emailsSent.day45DeletionWarning'],
        day30DeletionWarning:
          formData['lifecycle.emailsSent.day30DeletionWarning'],
        day14DeletionWarning:
          formData['lifecycle.emailsSent.day14DeletionWarning'],
        day7DeletionWarning:
          formData['lifecycle.emailsSent.day7DeletionWarning'],
        day1DeletionWarning:
          formData['lifecycle.emailsSent.day1DeletionWarning'],
      },
    }),
  } as LifecycleStateInput
}

type LifecycleScheduleState = {
  state: LifecycleState['state']
  scheduledForSoftDeletionAt?: Date | null
}
export function requiresScheduledSoftDeletionConfirmation(
  currentLifecycle: LifecycleScheduleState,
  nextLifecycle: LifecycleScheduleState
): boolean {
  // if we haven't set a scheduled soft deletion date, we don't need to confirm
  if (
    nextLifecycle.state !== 'lapsed' ||
    nextLifecycle.scheduledForSoftDeletionAt == null
  ) {
    return false
  }

  // if the scheduled soft deletion date hasn't changed we don't need to confirm
  if (
    currentLifecycle.state === 'lapsed' &&
    currentLifecycle.scheduledForSoftDeletionAt != null &&
    moment(currentLifecycle.scheduledForSoftDeletionAt).isSame(
      nextLifecycle.scheduledForSoftDeletionAt
    )
  ) {
    return false
  }

  return true
}
