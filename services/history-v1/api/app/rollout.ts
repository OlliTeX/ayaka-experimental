import crypto from 'node:crypto'

export type RolloutSettings = {
  historyBufferLevel?: number
  forcePersistBuffer?: boolean
  nextHistoryBufferLevel?: number | null
  nextHistoryBufferLevelRolloutPercentage?: number
}

export type HistoryBufferLevelOptions = {
  historyBufferLevel: number
  forcePersistBuffer: boolean
}

class Rollout {
  historyBufferLevel: number
  forcePersistBuffer: boolean
  nextHistoryBufferLevel: number | null
  nextHistoryBufferLevelRolloutPercentage: number

  constructor(settings: RolloutSettings) {
    // The history buffer level is used to determine whether to queue changes
    // in Redis or persist them directly to the chunk store.
    // If defaults to 0 (no queuing) if not set.
    this.historyBufferLevel = settings.historyBufferLevel || 0
    // The forcePersistBuffer flag will ensure the buffer is fully persisted before
    // any persist operation. Set this to true if you want to make the persisted-version
    // in Redis match the endVersion of the latest chunk. This should be set to true
    // when downgrading from a history buffer level that queues changes in Redis
    // without persisting them immediately.
    this.forcePersistBuffer = Boolean(settings.forcePersistBuffer)

    // Support gradual rollout of the next history buffer level
    // with a percentage of projects using it.
    this.nextHistoryBufferLevel = settings.nextHistoryBufferLevel || null
    this.nextHistoryBufferLevelRolloutPercentage =
      settings.nextHistoryBufferLevelRolloutPercentage || 0
  }

  report(logger: { info(fields: object, message: string): void }) {
    logger.info(
      {
        historyBufferLevel: this.historyBufferLevel,
        forcePersistBuffer: this.forcePersistBuffer,
        nextHistoryBufferLevel: this.nextHistoryBufferLevel,
        nextHistoryBufferLevelRolloutPercentage:
          this.nextHistoryBufferLevelRolloutPercentage,
      },
      this.historyBufferLevel > 0 || this.forcePersistBuffer
        ? 'using history buffer'
        : 'history buffer disabled'
    )
  }

  /**
   * Get the history buffer level for a project.
   */
  getHistoryBufferLevelOptions(projectId: string): HistoryBufferLevelOptions {
    // FIXME: store `settings.nextHistoryBufferLevel || 0` in the constructor and type the field as number, then drop both casts; null already compares as 0 here and a next level of 0 can never pass this check, so behaviour only changes for a negative historyBufferLevel (which throws in commitChanges either way)
    // a null next level compares as 0, matching the untyped implementation
    if (
      (this.nextHistoryBufferLevel as number) > this.historyBufferLevel &&
      this.nextHistoryBufferLevelRolloutPercentage > 0
    ) {
      const hash = crypto.createHash('sha1').update(projectId).digest('hex')
      const percentage = parseInt(hash.slice(0, 8), 16) % 100
      // If the project is in the rollout percentage, we use the next history buffer level.
      if (percentage < this.nextHistoryBufferLevelRolloutPercentage) {
        return {
          // FIXME: never null once the check above passes with a sane historyBufferLevel; this cast goes away with the `|| 0` change above
          historyBufferLevel: this.nextHistoryBufferLevel as number,
          forcePersistBuffer: this.forcePersistBuffer,
        }
      }
    }
    return {
      historyBufferLevel: this.historyBufferLevel,
      forcePersistBuffer: this.forcePersistBuffer,
    }
  }
}

export default Rollout
