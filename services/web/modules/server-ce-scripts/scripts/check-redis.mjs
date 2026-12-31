import { setTimeout } from 'node:timers/promises'
import RedisWrapper from '../../../app/src/infrastructure/RedisWrapper.mjs'

// Redis may still be starting up, e.g. when docker compose starts it along
// with this container: keep trying for 30s (REDIS_STARTUP_TIMEOUT, in ms).
const TIMEOUT = parseInt(process.env.REDIS_STARTUP_TIMEOUT || '30000', 10)

const rclient = RedisWrapper.client('health_check')
// The client reconnects by itself.
let lastError
rclient.on('error', err => {
  lastError = err
})

const deadline = Date.now() + TIMEOUT
while (true) {
  try {
    await rclient.healthCheck()
    console.error('Redis is up.')
    process.exit(0)
  } catch (err) {
    if (Date.now() >= deadline) {
      console.error('Cannot connect to redis.')
      console.error(lastError || err)
      process.exit(1)
    }
    await setTimeout(1000)
  }
}
