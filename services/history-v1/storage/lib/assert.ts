import OError from '@overleaf/o-error'
import check from 'check-types'
import { Blob } from '@overleaf/editor-core'

// FIXME: replace check-types with TypeScript types and zod parsing at the boundaries, then drop these runtime assertions and their casts
// check-types rejects non-string args at runtime, so the wrappers below accept unknown
const assert = check.assert

const MONGO_ID_REGEXP = /^[0-9a-f]{24}$/
const POSTGRES_ID_REGEXP = /^[1-9][0-9]{0,9}$/
const MONGO_OR_POSTGRES_ID_REGEXP = /^([0-9a-f]{24}|[1-9][0-9]{0,9})$/

function transaction(transaction: unknown, message?: string): void {
  assert.function(transaction, message)
}

function blobHash(arg: unknown, message?: string): void {
  try {
    assert.match(arg as string, Blob.HEX_HASH_RX, message)
  } catch (error) {
    throw OError.tag(error, message, { arg })
  }
}

/**
 * A project id is a string that contains either an integer (for projects stored in Postgres) or 24
 * hex digits (for projects stored in Mongo)
 */
function projectId(arg: unknown, message?: string): void {
  try {
    assert.match(arg as string, MONGO_OR_POSTGRES_ID_REGEXP, message)
  } catch (error) {
    throw OError.tag(error, message, { arg })
  }
}

/**
 * A chunk id is a string that contains either an integer (for projects stored in Postgres) or 24
 * hex digits (for projects stored in Mongo)
 */
function chunkId(arg: unknown, message?: string): void {
  try {
    assert.match(arg as string, MONGO_OR_POSTGRES_ID_REGEXP, message)
  } catch (error) {
    throw OError.tag(error, message, { arg })
  }
}

function mongoId(arg: unknown, message?: string): void {
  try {
    assert.match(arg as string, MONGO_ID_REGEXP, message)
  } catch (error) {
    throw OError.tag(error, message, { arg })
  }
}

function postgresId(arg: unknown, message?: string): void {
  try {
    assert.match(arg as string, POSTGRES_ID_REGEXP, message)
  } catch (error) {
    throw OError.tag(error, message, { arg })
  }
}

export default {
  ...assert,
  transaction,
  blobHash,
  projectId,
  chunkId,
  mongoId,
  postgresId,
  MONGO_ID_REGEXP,
  POSTGRES_ID_REGEXP,
}
