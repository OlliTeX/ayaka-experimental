import 'express'
import RequestLogger from '@overleaf/metrics'

// Add properties to Express's Request object that are defined in JS middleware
// or controllers and expected to be present in controllers.
declare global {
   
  namespace Express {
     
    interface Request {
      logger: RequestLogger
    }
  }
}
