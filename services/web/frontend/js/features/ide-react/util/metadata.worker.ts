import { extractMetaForDoc } from './extract-metadata-from-snapshot'
import type { Command, DocumentMetadata } from '../context/metadata-context'

export type MetadataWorkerRequest =
  | {
      type: 'init'
      packageMapping: Record<string, Command[]>
    }
  | {
      id: string
      type: 'extract'
      content: string
    }

export type MetadataWorkerResponse =
  | {
      id: string
      type: 'result'
      result: DocumentMetadata
    }
  | {
      id: string
      type: 'error'
      message: string
    }

let cachedPackageMapping: Record<string, Command[]> = {}

self.addEventListener(
  'message',
  (event: MessageEvent<MetadataWorkerRequest>) => {
    const message = event.data
    switch (message.type) {
      case 'init': {
        cachedPackageMapping = message.packageMapping
        break
      }

      case 'extract': {
        try {
          const result = extractMetaForDoc(
            message.content,
            cachedPackageMapping
          )
          self.postMessage({ id: message.id, type: 'result', result })
        } catch (error) {
          self.postMessage({
            id: message.id,
            type: 'error',
            message: error instanceof Error ? error.message : String(error),
          })
        }
        break
      }

      default:
        console.error('Unknown metadata worker message type:', message)
    }
  }
)
