import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CompileOptions,
  CompileResponseData,
  CompileTrigger,
  VorCompileOptions,
} from '@ol-types/compile'
import { isSplitTestEnabled } from '@/utils/splitTestUtils'
import usePersistedState from '@/shared/hooks/use-persisted-state'
import DocumentCompiler, { COMPILE_DELAY_MS } from '../util/compiler'
import {
  CompileKind,
  getCompileKind,
  VOR_EXTEND_DEBOUNCE_MS,
  VOR_EXTEND_MARGIN_PAGES,
} from '../util/vor'

type ReferenceUpdateStatus =
  | 'idle'
  | 'updating'
  | 'updating-whole-project'
  | 'failed'

// Compiling the visible region: a VOR compile produces the document up to
// the pages in view (plus a margin) by restarting from the project's
// checkpoint chain, and the CLSI fills the rest of the document with
// placeholder pages.  This hook owns everything the compile context needs
// for it: the request options added to every compile, the compile action
// behind Compile page and the command entry, and the extension compile that
// fires when the reader scrolls into the placeholders.  Available to the
// compile-visible-region experiment, which also turns checkpointing on,
// in a project whose compiles can restart from checkpoints.
export function useVorCompile({
  projectCanCompileVisibleRegion,
  rootDocInFolder,
  compiler,
  compiling,
  data,
  setCompiledOnce,
  pdfViewerPage,
  pdfViewerFirstVisiblePage,
  pdfViewerLastVisiblePage,
}: {
  projectCanCompileVisibleRegion: boolean
  rootDocInFolder: boolean
  compiler: DocumentCompiler
  compiling: boolean
  data: CompileResponseData | undefined
  setCompiledOnce: (value: boolean) => void
  pdfViewerPage: number | null
  pdfViewerFirstVisiblePage: number | null
  pdfViewerLastVisiblePage: number | null
}) {
  const canChooseVisibleRegionMode =
    projectCanCompileVisibleRegion &&
    isSplitTestEnabled('compile-visible-region')

  // Whether the reader compiles the page they are on or the whole document
  // (the default). Only opting into page mode turns visible region compiles
  // on: the compile shortcuts and an edit then compile a region, and
  // scrolling into the placeholders extends it. The whole document compiles
  // without checkpointing, as outside the experiment, and scrolling into the
  // placeholders of a partial PDF left on screen compiles it.
  const [preferVisibleRegion, setVisibleRegionMode] = usePersistedState(
    'compile-visible-region-mode',
    false,
    { listen: true }
  )
  // The choice is kept while the main document is in a folder, so that
  // moving it back to the top level restores the page.
  const canCompileVisibleRegion =
    canChooseVisibleRegionMode && preferVisibleRegion && !rootDocInFolder
  const compileModeSetting =
    !canChooseVisibleRegionMode || rootDocInFolder
      ? 'unavailable'
      : preferVisibleRegion
        ? 'page'
        : 'document'

  // the last page the reader can see: the current page or the last page
  // with any part in view, whichever is further on
  const viewedPage =
    pdfViewerLastVisiblePage !== null && pdfViewerPage !== null
      ? Math.max(pdfViewerPage, pdfViewerLastVisiblePage)
      : (pdfViewerLastVisiblePage ?? pdfViewerPage)

  // After a VOR compile, the last freshly typeset page; the pages after it
  // are placeholders.  Kept across a response without region stats (a
  // compile that errored or was refused leaves the placeholders on screen),
  // so extending can still be retried; cleared by a successful compile that
  // reported no region -- a full compile, or a VOR request the shim turned
  // into one -- since that leaves no placeholders.  Kept in either mode, so
  // that scrolling into the placeholders after choosing the whole document
  // compiles it.
  const [vorTypesetPages, setVorTypesetPages] = useState<number | null>(null)
  useEffect(() => {
    if (!canChooseVisibleRegionMode || !data) {
      setVorTypesetPages(null)
      return
    }
    const typeset = data.stats?.vorTypesetPages
    if (data.options?.vorEndPage && typeof typeset === 'number') {
      setVorTypesetPages(typeset)
    } else if (data.status === 'success' && data.stats) {
      setVorTypesetPages(null)
    }
  }, [canChooseVisibleRegionMode, data])

  // What the last compile that produced a result was.  Unlike
  // vorTypesetPages this is not kept for retrying an extension: it says
  // whether the PDF on screen is complete, so a visible region compile whose
  // PDF has placeholder pages is told apart from a request the shim turned
  // into a full compile.  A response that errored or was refused leaves the
  // previous PDF on screen and so the previous kind.  It is read from the
  // response alone: visible region compiles becoming unavailable leaves the
  // PDF on screen as it is.
  const [lastCompileKind, setLastCompileKind] = useState<CompileKind>('full')
  const [hasVisibleRegionChain, setHasVisibleRegionChain] = useState(false)
  const [showFullCompileReadyStatus, setShowFullCompileReadyStatus] =
    useState(false)
  const hasVisibleRegionChainRef = useRef(false)
  const processedDataRef = useRef<CompileResponseData | undefined>(undefined)
  useEffect(() => {
    if (!data) {
      setLastCompileKind('full')
      setHasVisibleRegionChain(false)
      hasVisibleRegionChainRef.current = false
      processedDataRef.current = undefined
      setShowFullCompileReadyStatus(false)
      return
    }
    if (data.status === 'success' && processedDataRef.current !== data) {
      processedDataRef.current = data
      const compileKind = getCompileKind(data.options?.vorEndPage, data.stats)
      const nextHasVisibleRegionChain = Boolean(data.options?.vor)
      setLastCompileKind(compileKind)
      setHasVisibleRegionChain(nextHasVisibleRegionChain)
      setShowFullCompileReadyStatus(
        compileKind !== 'visible-region' &&
          nextHasVisibleRegionChain &&
          !hasVisibleRegionChainRef.current
      )
      hasVisibleRegionChainRef.current = nextHasVisibleRegionChain
    }
  }, [data])

  // Read at compile time rather than render time, hence refs.  The end
  // page for an auto-compile on change is the viewed page plus the margin,
  // once a VOR-marked compile has succeeded so there is a chain built with
  // vor.sty to branch from (a result adopted from the compile cache may
  // come from a compile without it); the compile on load and the
  // whole-document compiles, such as the icon beside Compile page, stay
  // full checkpointing compiles, which is what refreshes the chain and the
  // placeholders.
  // The view page (first page in view) lets the plugin take a checkpoint
  // just before it in every checkpointing compile.
  const endPageRef = useRef<number | undefined>(undefined)
  const viewPageRef = useRef<number | undefined>(undefined)
  useEffect(() => {
    endPageRef.current =
      canCompileVisibleRegion &&
      viewedPage !== null &&
      data?.status === 'success' &&
      data.options?.vor
        ? viewedPage + VOR_EXTEND_MARGIN_PAGES
        : undefined
  }, [canCompileVisibleRegion, viewedPage, data])
  useEffect(() => {
    viewPageRef.current =
      canCompileVisibleRegion && pdfViewerFirstVisiblePage !== null
        ? pdfViewerFirstVisiblePage
        : undefined
  }, [canCompileVisibleRegion, pdfViewerFirstVisiblePage])

  // the VOR options every compile request carries
  const getVorOptions = useCallback(
    (options: CompileOptions): VorCompileOptions => {
      if (!canChooseVisibleRegionMode) {
        return { compileModeSetting }
      }
      if (options.compileTrigger === 'download') {
        return { checkpointing: false, compileModeSetting }
      }
      if (!canCompileVisibleRegion) {
        // whole document mode, which the server then doesn't checkpoint
        return { checkpointing: false, compileModeSetting }
      }
      return {
        compileModeSetting,
        // a VOR-enabled client marks all its compiles, so their checkpoint
        // chains are built for VOR restarts
        vor: true,
        vorViewPage: viewPageRef.current,
        vorEndPage:
          options.isAutoCompileOnChange && options.vorEndPage === undefined
            ? endPageRef.current
            : options.vorEndPage,
      }
    },
    [canChooseVisibleRegionMode, canCompileVisibleRegion, compileModeSetting]
  )
  useEffect(() => {
    compiler.getVorOptions = getVorOptions
  }, [compiler, getVorOptions])

  // A VOR result can leave references stale, so replace it with a full compile.
  const handledReferenceWarningsRef = useRef<CompileResponseData | undefined>(
    undefined
  )
  const pendingReferenceWarningRef = useRef<CompileResponseData | undefined>(
    undefined
  )
  const referenceUpdateNotBeforeRef = useRef<number>(0)
  const [referenceUpdateRetry, setReferenceUpdateRetry] = useState(0)
  const [referenceUpdateStatus, setReferenceUpdateStatus] =
    useState<ReferenceUpdateStatus>('idle')

  useEffect(() => {
    if (!canCompileVisibleRegion || compiling) {
      setReferenceUpdateStatus(status =>
        status === 'failed' ? 'idle' : status
      )
    }
  }, [canCompileVisibleRegion, compiling])

  // Run a whole-document compile
  const updateReferences = useCallback(
    async (data: CompileResponseData) => {
      setReferenceUpdateStatus(
        data.stats?.vorFdbNeedsFullCompile
          ? 'updating-whole-project'
          : 'updating'
      )
      setCompiledOnce(true)
      try {
        const delay = referenceUpdateNotBeforeRef.current - performance.now()
        if (delay > 0) {
          await new Promise(resolve => window.setTimeout(resolve, delay))
        }
        if (compiler.compilingRef.current) {
          pendingReferenceWarningRef.current = undefined
          setReferenceUpdateStatus('idle')
          setReferenceUpdateRetry(retry => retry + 1)
          return
        }
        handledReferenceWarningsRef.current = data
        pendingReferenceWarningRef.current = undefined
        const result = await compiler.compile({
          compileTrigger: 'reference-update',
        })
        setReferenceUpdateStatus(
          result?.stats?.vorLabelsChanged ||
            result?.stats?.vorUndefinedReferences
            ? 'failed'
            : 'idle'
        )
      } catch {
        pendingReferenceWarningRef.current = undefined
        setReferenceUpdateStatus('idle')
      }
    },
    [compiler, setCompiledOnce]
  )

  // Trigger a whole-document compile when the VOR result needs dependencies
  // or references updated.
  useEffect(() => {
    const requiresFullCompile = Boolean(
      data?.stats?.vorEndPage &&
      (data.stats?.vorLabelsChanged ||
        data.stats?.vorUndefinedReferences ||
        data.stats?.vorFdbNeedsFullCompile)
    )
    const compileInProgress = compiling || compiler.compilingRef.current
    const responseAlreadyHandled =
      handledReferenceWarningsRef.current === data ||
      pendingReferenceWarningRef.current === data

    if (
      !data ||
      !canCompileVisibleRegion ||
      !requiresFullCompile ||
      compileInProgress ||
      responseAlreadyHandled
    ) {
      return
    }
    // Remember this response before rerendering, to avoid compiling it again.
    pendingReferenceWarningRef.current = data
    referenceUpdateNotBeforeRef.current = performance.now() + COMPILE_DELAY_MS
    updateReferences(data)
  }, [
    canCompileVisibleRegion,
    compiler,
    compiling,
    data,
    referenceUpdateRetry,
    updateReferences,
  ])

  // compile up to a page (a one-shot option, not remembered)
  const compileRegionToPage = useCallback(
    (page: number, trigger?: CompileTrigger) => {
      setCompiledOnce(true)
      return compiler.compile({
        vorEndPage: page,
        compileTrigger: trigger,
      })
    },
    [compiler, setCompiledOnce]
  )

  // compile the visible region, or the whole document when there is nothing
  // to branch from yet (or VOR compiles are off): Compile page, the compile
  // shortcuts in page mode and the command entry
  const compileVisibleRegion = useCallback(
    async (trigger: CompileTrigger = 'button') => {
      const page = endPageRef.current
      if (page === undefined) {
        setCompiledOnce(true)
        await compiler.compile({ compileTrigger: trigger })
      } else {
        await compileRegionToPage(page, trigger)
      }
    },
    [compiler, compileRegionToPage, setCompiledOnce]
  )

  // Extend the compile as soon as any part of a placeholder page is in
  // view, after a short pause so slow scrolling does not start a compile
  // for every page; once the reader has chosen the whole document, compile
  // that instead, which then leaves no placeholders.  An extension that did
  // not move the boundary is not retried for the same target: scrolling
  // further asks again.  The compiler drops a request while another compile
  // is in flight, which an edit can start during the pause: the timer reads
  // the same flag the compiler is about to check and leaves no mark then, so
  // the extension is retried as soon as that compile is over, when the
  // effect re-runs on `compiling`.
  const extendedRef = useRef<{ boundary: number; target: number } | null>(null)
  useEffect(() => {
    if (vorTypesetPages === null) {
      // no placeholders on screen: a record from before the last full
      // compile must not suppress an extension after the next VOR compile
      extendedRef.current = null
      return
    }
    if (viewedPage === null || compiling) {
      return
    }
    if (viewedPage <= vorTypesetPages) {
      return
    }
    const boundary = vorTypesetPages
    const target = viewedPage + VOR_EXTEND_MARGIN_PAGES
    const last = extendedRef.current
    if (last && last.boundary === boundary && target <= last.target) {
      return
    }
    const timer = window.setTimeout(() => {
      if (compiler.compilingRef.current) {
        return // the compiler would drop it; retried once that compile is over
      }
      extendedRef.current = { boundary, target }
      if (canCompileVisibleRegion) {
        compileRegionToPage(target, 'scroll')
      } else {
        setCompiledOnce(true)
        compiler.compile({ compileTrigger: 'scroll' })
      }
    }, VOR_EXTEND_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [
    canCompileVisibleRegion,
    vorTypesetPages,
    viewedPage,
    compiling,
    compiler,
    compileRegionToPage,
    setCompiledOnce,
  ])

  return {
    canCompileVisibleRegion,
    canChooseVisibleRegionMode,
    setVisibleRegionMode,
    compileVisibleRegion,
    lastCompileKind,
    hasVisibleRegionChain,
    showFullCompileReadyStatus,
    referenceUpdateStatus:
      canCompileVisibleRegion &&
      (referenceUpdateStatus !== 'failed' || !compiling)
        ? referenceUpdateStatus
        : 'idle',
  }
}
