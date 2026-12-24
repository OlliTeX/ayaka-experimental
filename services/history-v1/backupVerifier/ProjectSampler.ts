import { objectIdFromDate } from './utils.ts'
import { db } from '../storage/lib/mongodb.ts'
import Settings from '@overleaf/settings'
import type { Document } from 'mongodb'

const projectsCollection = db.collection('projects')

const HAS_PROJECTS_WITHOUT_HISTORY = Settings.hasProjectsWithoutHistory

export async function* getProjectsCreatedInDateRangeCursor(
  start: Date,
  end: Date,
  N: number
): AsyncGenerator<string> {
  yield* getSampleProjectsCursor(N, [
    {
      $match: {
        _id: {
          $gt: objectIdFromDate(start),
          $lte: objectIdFromDate(end),
        },
      },
    },
  ])
}

export async function* getProjectsUpdatedInDateRangeCursor(
  start: Date,
  end: Date,
  N: number
): AsyncGenerator<string> {
  yield* getSampleProjectsCursor(N, [
    {
      $match: {
        'overleaf.history.updatedAt': {
          $gt: start,
          $lte: end,
        },
      },
    },
  ])
}

export async function* getSampleProjectsCursor(
  N: number,
  preSampleAggregationStages: Document[] = []
): AsyncGenerator<string> {
  const cursor = projectsCollection.aggregate([
    ...preSampleAggregationStages,
    { $sample: { size: N } },
    { $project: { 'overleaf.history.id': 1 } },
  ])

  let validProjects = 0
  let hasInvalidProject = false

  for await (const project of cursor) {
    if (HAS_PROJECTS_WITHOUT_HISTORY && !project.overleaf?.history?.id) {
      hasInvalidProject = true
      continue
    }
    validProjects++
    yield project.overleaf.history.id.toString()
  }

  if (validProjects === 0 && hasInvalidProject) {
    yield* getSampleProjectsCursor(N, preSampleAggregationStages)
  }
}
