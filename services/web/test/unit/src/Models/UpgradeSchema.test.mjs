import { describe, expect, it } from 'vitest'
import { OnboardingDataCollectionSchema } from '../../../../app/src/models/OnboardingDataCollection.mjs'
import { SamlCacheSchema } from '../../../../app/src/models/SamlCache.mjs'

describe('6.4.1 schema fields', function () {
  it('includes the onboarding update preference and SAML binding hash', function () {
    expect(OnboardingDataCollectionSchema.paths.shouldReceiveUpdates).to.exist
    expect(SamlCacheSchema.paths.bindingHash).to.exist
  })
})
