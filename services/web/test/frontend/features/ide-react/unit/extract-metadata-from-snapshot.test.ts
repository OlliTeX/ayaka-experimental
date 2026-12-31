import { expect } from 'chai'
import { Snapshot } from '@overleaf/editor-core'
import { ProjectSnapshot } from '@/infrastructure/project-snapshot'
import {
  extractMetaForDoc,
  extractMetaFromSnapshot,
  setupWorkerListener,
} from '@/features/ide-react/util/extract-metadata-from-snapshot'
import type { Command } from '@/features/ide-react/context/metadata-context'
import type { MetadataWorkerRequest } from '@/features/ide-react/util/metadata.worker'

/**
 * A fake worker that runs extractMetaForDoc synchronously on the main thread
 * and posts the result back via the message listener. This lets us test the
 * full wiring (extractMetaFromSnapshot → worker → response) without a real
 * Web Worker (jsdom does not support them).
 */
function createMockMetadataWorker(): Worker {
  let packageMapping: Record<string, Command[]> = {}
  const listeners: ((event: MessageEvent) => void)[] = []
  return {
    postMessage(data: MetadataWorkerRequest) {
      if (data.type === 'init') {
        packageMapping = data.packageMapping
        return
      }
      const result = extractMetaForDoc(data.content, packageMapping)
      const event = new MessageEvent('message', {
        data: { id: data.id, type: 'result', result },
      })
      for (const listener of listeners) {
        listener(event)
      }
    },
    addEventListener(_type: string, listener: (event: MessageEvent) => void) {
      listeners.push(listener)
    },
    removeEventListener() {},
    terminate() {},
  } as unknown as Worker
}

const mockPackageMapping: Record<string, Command[]> = {
  graphicx: [
    {
      caption: '\\includegraphics[]{}',
      snippet: '\\includegraphics[$1]{$2}',
      meta: 'graphicx-cmd',
      score: 1.46,
    },
  ],
  amsmath: [
    {
      caption: '\\frac{}{}',
      snippet: '\\frac{$1}{$2}',
      meta: 'amsmath-cmd',
      score: 1.2,
    },
  ],
}

describe('extractMetaForDoc', function () {
  it('extracts a single \\usepackage', function () {
    const result = extractMetaForDoc(
      '\\usepackage{graphicx}',
      mockPackageMapping
    )
    expect(result.packageNames).to.deep.equal(['graphicx'])
  })

  it('extracts comma-separated packages', function () {
    const result = extractMetaForDoc(
      '\\usepackage{graphicx,amsmath}',
      mockPackageMapping
    )
    expect(result.packageNames).to.deep.equal(['graphicx', 'amsmath'])
  })

  it('extracts \\usepackage with options', function () {
    const result = extractMetaForDoc(
      '\\usepackage[utf8]{graphicx}',
      mockPackageMapping
    )
    expect(result.packageNames).to.deep.equal(['graphicx'])
  })

  it('extracts \\RequirePackage', function () {
    const result = extractMetaForDoc(
      '\\RequirePackage{graphicx}',
      mockPackageMapping
    )
    expect(result.packageNames).to.deep.equal(['graphicx'])
  })

  it('extracts \\RequirePackage with options', function () {
    const result = extractMetaForDoc(
      '\\RequirePackage[key=value]{graphicx}',
      mockPackageMapping
    )
    expect(result.packageNames).to.deep.equal(['graphicx'])
  })

  it('extracts \\label', function () {
    const result = extractMetaForDoc('\\label{sec:intro}', mockPackageMapping)
    expect(result.labels).to.deep.equal(['sec:intro'])
  })

  it('extracts label= option syntax', function () {
    const result = extractMetaForDoc(
      '\\begin{figure}[label=fig:plot]',
      mockPackageMapping
    )
    expect(result.labels).to.include('fig:plot')
  })

  it('extracts label={value} option syntax with braces', function () {
    const result = extractMetaForDoc(
      '\\begin{lstlisting}[label={code:main}]\nsome code\n\\end{lstlisting}',
      mockPackageMapping
    )
    expect(result.labels).to.include('code:main')
  })

  it('does not duplicate labels from parser and regex', function () {
    const result = extractMetaForDoc(
      '\\label{fig:plot}\n\\begin{figure}[label=fig:plot]',
      mockPackageMapping
    )
    const count = result.labels.filter(l => l === 'fig:plot').length
    expect(count).to.equal(1)
  })

  it('ignores commented-out \\usepackage', function () {
    const result = extractMetaForDoc(
      '% \\usepackage{graphicx}',
      mockPackageMapping
    )
    expect(result.packageNames).to.deep.equal([])
  })

  it('ignores commented-out \\label', function () {
    const result = extractMetaForDoc('% \\label{sec:intro}', mockPackageMapping)
    expect(result.labels).to.deep.equal([])
  })

  it('ignores commented-out label= syntax', function () {
    const result = extractMetaForDoc('% label=fig:plot]', mockPackageMapping)
    expect(result.labels).to.deep.equal([])
  })

  it('looks up package commands from packageMapping', function () {
    const result = extractMetaForDoc(
      '\\usepackage{graphicx}',
      mockPackageMapping
    )
    expect(result.packages).to.have.property('graphicx')
    expect(result.packages.graphicx).to.deep.equal(mockPackageMapping.graphicx)
  })

  it('does not include unknown packages in packages map', function () {
    const result = extractMetaForDoc(
      '\\usepackage{my-custom-pkg}',
      mockPackageMapping
    )
    expect(result.packageNames).to.deep.equal(['my-custom-pkg'])
    expect(result.packages).to.deep.equal({})
  })

  it('enforces 80-char max length for labels', function () {
    const longLabel = 'a'.repeat(100)
    const result = extractMetaForDoc(
      `\\label{${longLabel}}`,
      mockPackageMapping
    )
    expect(result.labels).to.deep.equal([])
  })

  it('enforces 80-char max length for package names', function () {
    const longPkg = 'a'.repeat(100)
    const result = extractMetaForDoc(
      `\\usepackage{${longPkg}}`,
      mockPackageMapping
    )
    expect(result.packageNames).to.deep.equal([])
  })

  it('returns empty metadata for empty content', function () {
    const result = extractMetaForDoc('', mockPackageMapping)
    expect(result.labels).to.deep.equal([])
    expect(result.packages).to.deep.equal({})
    expect(result.packageNames).to.deep.equal([])
  })

  it('returns empty metadata for content with only comments', function () {
    const result = extractMetaForDoc(
      '% This is a comment\n% \\usepackage{foo}',
      mockPackageMapping
    )
    expect(result.labels).to.deep.equal([])
    expect(result.packageNames).to.deep.equal([])
  })

  it('extracts multiple packages and labels from a full document', function () {
    const content = [
      '\\documentclass{article}',
      '\\usepackage{graphicx}',
      '\\usepackage{amsmath}',
      '\\begin{document}',
      '\\label{sec:intro}',
      '\\label{fig:plot}',
      '\\end{document}',
    ].join('\n')

    const result = extractMetaForDoc(content, mockPackageMapping)
    expect(result.packageNames).to.deep.equal(['graphicx', 'amsmath'])
    expect(result.labels).to.deep.equal(['sec:intro', 'fig:plot'])
    expect(result.packages).to.have.property('graphicx')
    expect(result.packages).to.have.property('amsmath')
  })
})

describe('extractMetaFromSnapshot', function () {
  let mockWorker: Worker

  beforeEach(function () {
    mockWorker = createMockMetadataWorker()
    setupWorkerListener(mockWorker)
  })

  it('extracts metadata from all documents in the snapshot', async function () {
    const files = {
      'main.tex': {
        content: '\\usepackage{graphicx}\n\\label{sec:intro}',
      },
      'chapter.tex': {
        content: '\\usepackage{amsmath}\n\\label{eq:1}',
      },
    }

    const projectSnapshot = new ProjectSnapshot('test')
    // @ts-expect-error accessing private property to set up test snapshot
    projectSnapshot.snapshot = Snapshot.fromRaw({ files })

    const { result } = await extractMetaFromSnapshot(
      mockWorker,
      projectSnapshot,
      mockPackageMapping
    )

    expect(result).to.have.property('main.tex')
    expect(result).to.have.property('chapter.tex')
    expect(result['main.tex'].packageNames).to.deep.equal(['graphicx'])
    expect(result['main.tex'].labels).to.deep.equal(['sec:intro'])
    expect(result['chapter.tex'].packageNames).to.deep.equal(['amsmath'])
    expect(result['chapter.tex'].labels).to.deep.equal(['eq:1'])
  })

  it('skips documents with no content', async function () {
    const files = {
      'main.tex': {
        content: '\\usepackage{graphicx}',
      },
    }

    const projectSnapshot = new ProjectSnapshot('test')
    // @ts-expect-error accessing private property to set up test snapshot
    projectSnapshot.snapshot = Snapshot.fromRaw({ files })

    const { result } = await extractMetaFromSnapshot(
      mockWorker,
      projectSnapshot,
      mockPackageMapping
    )
    expect(Object.keys(result)).to.deep.equal(['main.tex'])
  })

  it('reuses cached metadata for unchanged documents', async function () {
    const files = {
      'main.tex': {
        content: '\\usepackage{graphicx}\n\\label{sec:intro}',
      },
    }

    const projectSnapshot = new ProjectSnapshot('test')
    // @ts-expect-error accessing private property to set up test snapshot
    projectSnapshot.snapshot = Snapshot.fromRaw({ files })

    const first = await extractMetaFromSnapshot(
      mockWorker,
      projectSnapshot,
      mockPackageMapping
    )
    expect(first.result['main.tex'].packageNames).to.deep.equal(['graphicx'])

    const second = await extractMetaFromSnapshot(
      mockWorker,
      projectSnapshot,
      mockPackageMapping,
      first.cache
    )
    expect(second.result['main.tex']).to.equal(first.result['main.tex'])
  })
})
