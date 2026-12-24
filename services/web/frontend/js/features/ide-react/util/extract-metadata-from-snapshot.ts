import { NodeType, SyntaxNodeRef } from '@lezer/common'
import { parser } from '@/features/source-editor/lezer-latex/latex.mjs'
import type { ProjectFiles } from '@/infrastructure/project-snapshot'
import type { Command, DocumentMetadata } from '../context/metadata-context'
import type { MetadataWorkerResponse } from './metadata.worker'
import { v4 as uuid } from 'uuid'

/**
 * Extract one doc's package names and labels with the Lezer LaTeX parser.
 */
export function extractMetaForDoc(
  content: string,
  packageMapping: Record<string, Command[]>
): DocumentMetadata {
  const tree = parser.parse(content)

  const labels: string[] = []
  const packageNames: string[] = []

  const matcher = NodeType.match<(nodeRef: SyntaxNodeRef) => boolean | void>({
    // \usepackage[options]{pkg1,pkg2}
    // Grammar chain: UsePackage → PackageArgument → ShortTextArgument → ShortArg
    UsePackage(nodeRef) {
      const packageArg = nodeRef.node
        .getChild('PackageArgument')
        ?.getChild('ShortTextArgument')
        ?.getChild('ShortArg')

      if (packageArg) {
        // Handles comma-separated packages, e.g. \usepackage{amsmath,tikz}
        const raw = content.substring(packageArg.from, packageArg.to).trim()
        for (const pkg of raw.split(',')) {
          const trimmed = pkg.trim()
          if (trimmed && trimmed.length <= 80) {
            packageNames.push(trimmed)
          }
        }
      }
      return false
    },

    // \label{text}
    // Grammar chain: Label → LabelArgument → ShortTextArgument → ShortArg
    Label(nodeRef) {
      const labelArg = nodeRef.node
        .getChild('LabelArgument')
        ?.getChild('ShortTextArgument')
        ?.getChild('ShortArg')

      if (labelArg) {
        const label = content.substring(labelArg.from, labelArg.to).trim()
        if (label && label.length <= 80) {
          labels.push(label)
        }
      }
      return false
    },

    // \RequirePackage[options]{pkg1,pkg2}
    // Same grammar structure as UsePackage (added RequirePackageCtrlSeq to grammar).
    RequirePackage(nodeRef) {
      const packageArg = nodeRef.node
        .getChild('PackageArgument')
        ?.getChild('ShortTextArgument')
        ?.getChild('ShortArg')

      if (packageArg) {
        const raw = content.substring(packageArg.from, packageArg.to).trim()
        for (const pkg of raw.split(',')) {
          const trimmed = pkg.trim()
          if (trimmed && trimmed.length <= 80) {
            packageNames.push(trimmed)
          }
        }
      }
      return false
    },
  })

  // The parser makes no Label node for a `label=` option, so regex-scan every
  // OptionalArgument and VerbatimContent fragment. VerbatimContent is needed
  // because lstlisting and minted absorb the [...] into it.
  const labelOptionFragments: string[] = []

  tree.iterate({
    enter(nodeRef: SyntaxNodeRef) {
      if (nodeRef.name === 'OptionalArgument') {
        labelOptionFragments.push(content.substring(nodeRef.from, nodeRef.to))
      }
      if (nodeRef.name === 'VerbatimContent') {
        labelOptionFragments.push(content.substring(nodeRef.from, nodeRef.to))
      }
      return matcher(nodeRef.type)?.(nodeRef)
    },
  })

  for (const text of labelOptionFragments) {
    extractLabelsFromLabelOption(text, labels)
  }

  const packages: Record<string, Command[]> = {}
  for (const pkgName of packageNames) {
    if (packageMapping[pkgName]) {
      packages[pkgName] = packageMapping[pkgName]
    }
  }

  return { labels, packages, packageNames }
}

export type MetaCache = Map<string, { content: string; meta: DocumentMetadata }>

/**
 * Extract metadata for every doc in the project snapshot, keyed by pathname
 * rather than doc id. `cache` skips docs whose content is unchanged since the
 * last extraction. Runs in a Web Worker so the main thread is not blocked.
 */
export async function extractMetaFromSnapshot(
  worker: Worker,
  projectSnapshot: ProjectFiles,
  packageMapping: Record<string, Command[]>,
  cache: MetaCache = new Map()
): Promise<{ result: Record<string, DocumentMetadata>; cache: MetaCache }> {
  const result: Record<string, DocumentMetadata> = {}
  const newCache: MetaCache = new Map()

  // Send packageMapping once so it isn't cloned per document.
  worker.postMessage({ type: 'init', packageMapping })

  for (const docPath of projectSnapshot.getDocPaths()) {
    const content = projectSnapshot.getDocContents(docPath)
    if (!content) continue

    const cached = cache.get(docPath)
    if (cached && cached.content === content) {
      result[docPath] = cached.meta
      newCache.set(docPath, cached)
    } else {
      const meta = await extractMetaViaWorker(worker, content)
      result[docPath] = meta
      newCache.set(docPath, { content, meta })
    }
  }

  return { result, cache: newCache }
}

/**
 * Send a document to the metadata worker for extraction and return the result
 * as a Promise. Uses request IDs to match responses (same pattern as
 * ReferenceIndexer.searchResolvers).
 */
const pendingRequests = new Map<
  string,
  { resolve: (result: DocumentMetadata) => void; reject: (err: Error) => void }
>()

function rejectAllPending(error: Error) {
  const pending = Array.from(pendingRequests.values())
  pendingRequests.clear()
  for (const { reject } of pending) {
    reject(error)
  }
}

export function setupWorkerListener(worker: Worker) {
  worker.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as MetadataWorkerResponse
    if (data.type === 'result') {
      const pending = pendingRequests.get(data.id)
      if (pending) {
        pending.resolve(data.result)
        pendingRequests.delete(data.id)
      }
    } else if (data.type === 'error') {
      const pending = pendingRequests.get(data.id)
      if (pending) {
        pending.reject(new Error(data.message))
        pendingRequests.delete(data.id)
      }
    }
  })

  worker.addEventListener('error', () => {
    rejectAllPending(new Error('Metadata worker error'))
  })

  worker.addEventListener('messageerror', () => {
    rejectAllPending(new Error('Metadata worker messageerror'))
  })
}

export function teardownWorker() {
  rejectAllPending(new Error('Metadata worker terminated'))
}

export function extractMetaViaWorker(
  worker: Worker,
  content: string
): Promise<DocumentMetadata> {
  return new Promise((resolve, reject) => {
    const id = uuid()
    pendingRequests.set(id, { resolve, reject })
    worker.postMessage({ id, type: 'extract', content })
  })
}

/**
 * Append the labels named by `label=` options in this fragment.
 */
function extractLabelsFromLabelOption(text: string, labels: string[]) {
  const labelOptionRe = /\blabel={?(.{0,80}?)[\s},\]]/g
  for (const line of text.split('\n')) {
    let match
    while ((match = labelOptionRe.exec(line))) {
      const label = match[1].trim()
      if (label && label.length <= 80 && !labels.includes(label)) {
        labels.push(label)
      }
    }
    labelOptionRe.lastIndex = 0
  }
}
