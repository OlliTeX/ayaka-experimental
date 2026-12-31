import { expect } from 'chai'
import type { ErrorEvent } from '@sentry/types/types/event'
import { sanitizeExceptionValues } from '@/infrastructure/error-reporter'

const pdfUrl =
  'https://compiles.overleafusercontent.com/zone/c/project/bda4c86a487cc922bcad4680/user/aa2cf73919e2f0d4a0cdeee4/build/43edf834356-a5ddbae35cdd109e/output/output.pdf'

const redactedPdfUrl =
  'https://compiles.overleafusercontent.com/zone/c/project/bda4c86a487cc922bcad4680/user/aa2cf73919e2f0d4a0cdeee4/build/[redacted]/output/output.pdf'

describe('error-reporter', function () {
  describe('sanitizeExceptionValues', function () {
    it('redacts the build id in an exception value', function () {
      const event = {
        type: undefined,
        exception: {
          values: [
            {
              type: 'ResponseException',
              value: `Unexpected server response (403) while retrieving PDF "${pdfUrl}".`,
            },
          ],
        },
      } as ErrorEvent

      sanitizeExceptionValues(event)

      expect(event.exception?.values?.[0].value).to.equal(
        `Unexpected server response (403) while retrieving PDF "${redactedPdfUrl}".`
      )
    })

    it('redacts a truncated build id', function () {
      const event = {
        type: undefined,
        exception: {
          values: [{ value: 'retrieving PDF "/build/959e33f00b7-49de867354…' }],
        },
      } as ErrorEvent

      sanitizeExceptionValues(event)

      expect(event.exception?.values?.[0].value).to.equal(
        'retrieving PDF "/build/[redacted]…'
      )
    })

    it('redacts build and content ids in an exception value', function () {
      const event = {
        type: undefined,
        exception: {
          values: [
            {
              value:
                'failed /build/ec022e7b047-b7799abf31e3ac4f/output.pdf and /content/5ed48616788-bd50bc49563858ab/abc',
            },
          ],
        },
      } as ErrorEvent

      sanitizeExceptionValues(event)

      expect(event.exception?.values?.[0].value).to.equal(
        'failed /build/[redacted]/output.pdf and /content/[redacted]/abc'
      )
    })
  })
})
