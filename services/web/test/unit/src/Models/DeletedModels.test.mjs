import { describe, expect, it } from 'vitest'
import { DeletedUserSchema } from '../../../../app/src/models/DeletedUser.mjs'
import { DeletedProject } from '../../../../app/src/models/DeletedProject.mjs'

const DeletedProjectSchema = DeletedProject.schema

describe('managed deletion schemas', function () {
  it('includes the user lifecycle fields and partial indexes', function () {
    for (const field of [
      'verify_delete',
      'subscriptionId',
      'expiresAt',
      'expiredAt',
      'notificationSentAt',
    ]) {
      expect(DeletedUserSchema.path(`deleterData.${field}`)).toBeDefined()
    }

    const indexes = DeletedUserSchema.indexes()
    expect(
      indexes.some(
        ([fields]) =>
          fields['deleterData.verify_delete'] === 1 &&
          fields['deleterData.expiresAt'] === 1
      )
    ).toBe(true)
    expect(
      indexes.some(
        ([fields, options]) =>
          fields['deleterData.verify_delete'] === 1 &&
          fields['deleterData.notificationSentAt'] === 1 &&
          options.name ===
            'deleterData_verify_delete_notificationSentAt_1_unexpired_partial'
      )
    ).toBe(true)
  })

  it('includes the project lifecycle fields and partial index', function () {
    for (const field of ['verify_delete', 'subscriptionId', 'expiresAt', 'expiredAt']) {
      expect(DeletedProjectSchema.path(`deleterData.${field}`)).toBeDefined()
    }

    expect(
      DeletedProjectSchema.indexes().some(
        ([fields, options]) =>
          fields['deleterData.verify_delete'] === 1 &&
          fields['deleterData.expiresAt'] === 1 &&
          options.partialFilterExpression['deleterData.expiredAt'] === null
      )
    ).toBe(true)
  })
})
