import 'express'

declare global {
   
  namespace Express {
     
    interface Request {
      // Set by Metrics.http.monitor (libraries/metrics/http.js)
      logger: {
        addFields(fields: Record<string, unknown>): void
        setLevel(level: 'debug' | 'info' | 'warn' | 'error'): void
      }
    }
  }
}
