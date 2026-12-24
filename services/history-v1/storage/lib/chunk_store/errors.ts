import OError from '@overleaf/o-error'

export class ChunkVersionConflictError extends OError {}
export class BaseVersionConflictError extends OError {}
export class JobNotFoundError extends OError {}
export class JobNotReadyError extends OError {}
export class VersionOutOfBoundsError extends OError {}
export class VersionOutsideCurrentChunkError extends OError {}
