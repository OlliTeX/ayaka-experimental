import type { Request, Response } from 'express'
import logger from '@overleaf/logger'
import { expressify } from '@overleaf/promise-utils'
import { mongodb } from '../../storage/index.ts'

function status(req: Request, res: Response) {
  res.send('history-v1 is up')
}

function healthCheck(req: Request, res: Response) {
  res.send('OK')
}

async function smokeTest(req: Request, res: Response) {
  try {
    await mongodb.db.command({ ping: 1 })
  } catch (err) {
    logger.warn({ err }, 'Lost connection with MongoDB')
    res.status(500).send('Lost connection with MongoDB')
    return
  }
  res.send('history-v1 is up')
}

export default {
  status,
  healthCheck,
  smokeTest: expressify(smokeTest),
}
