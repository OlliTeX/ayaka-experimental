import 'express'

declare global {
  // eslint-disable-next-line no-unused-vars
  namespace Express {
    // eslint-disable-next-line no-unused-vars
    interface Request {
      // Set by Metrics.http.monitor (libraries/metrics/http.js)
      logger: {
        addFields(fields: Record<string, unknown>): void
        setLevel(level: 'debug' | 'info' | 'warn' | 'error'): void
      }
    }
  }
}
