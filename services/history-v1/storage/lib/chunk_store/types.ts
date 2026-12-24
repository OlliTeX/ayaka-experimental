export type ChunkRecord = {
  id: string
  startVersion: number
  endVersion: number
  endTimestamp: Date | null | undefined
}

export type OldChunk = {
  chunkId: string
  projectId: string
}

export type GetLatestChunkOptions = {
  readOnly?: boolean
}

export type GetChunkForVersionOptions = {
  preferNewer?: boolean
}

export type ConfirmCreateOptions = {
  earliestChangeTimestamp?: Date
  oldChunkId?: string
}

export type ConfirmUpdateOptions = {
  earliestChangeTimestamp?: Date
}
