import getMeta from '../../../utils/meta'
import {
  deleteJSON,
  FetchError,
  postJSON,
} from '../../../infrastructure/fetch-json'
import { debounce, DebouncedFunc } from 'lodash'
import { EDITOR_SESSION_ID, trackPdfDownload } from './metrics'
import { enablePdfCaching } from './pdf-caching-flags'
import { debugConsole } from '@/utils/debugging'
import { signalWithTimeout } from '@/utils/abort-signal'
import { Dispatch, SetStateAction } from 'react'
import { OpenDocuments } from '@/features/ide-react/editor/open-documents'
import {
  CompileOptions,
  CompileResponseData,
  CompileResult,
  CompileTrigger,
  VorCompileOptions,
} from '@ol-types/compile'
import { DeliveryLatencies } from './types'
import { RootDocInfo } from '@/shared/hooks/use-root-doc'
import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'
import { TopVisiblePosition } from '@/shared/hooks/use-editor-scroll-position'
import { isSplitTestEnabled } from '@/utils/splitTestUtils'
import { Socket } from '@/features/ide-react/connection/types/socket'

const AUTO_COMPILE_MAX_WAIT = 5000
// We add a 2 second debounce to sending user changes to server if they aren't
// collaborating with anyone. This needs to be higher than SINGLE_USER_FLUSH_DELAY, and allow for
// client to server latency, otherwise we compile before the op reaches the server
// and then again on ack.
const AUTO_COMPILE_DEBOUNCE = 2500

// If there is a pending op, wait for it to be saved before compiling
const PENDING_OP_MAX_WAIT = 10000

// real-time waits on web for a build for up to 10 minutes
// (MAX_WAIT_FOR_COMPILE_MS in WebApiManager.js) before it answers "pending"
const WAIT_FOR_COMPILE_VIA_REAL_TIME_TIMEOUT_MS = 10 * 60_000 + 30_000

// web waits up to 30s on clsi for a build (EDITOR_WAIT_FOR_COMPILE_TIMEOUT_MS
// in CompileController.mjs) before it answers "pending"
const WAIT_FOR_COMPILE_POLL_TIMEOUT_MS = 30_000 + 5_000
// failed polls in a row
const WAIT_FOR_COMPILE_POLL_ATTEMPTS = 5

// web turns away a second compile within a second of the first
// (COMPILE_DELAY in CompileManager.mjs)
export const COMPILE_DELAY_MS = 1000

const searchParams = new URLSearchParams(window.location.search)

export default class DocumentCompiler {
  compilingRef: React.MutableRefObject<boolean>
  projectId: string
  setChangedAt: Dispatch<SetStateAction<number>>
  setCompiling: Dispatch<SetStateAction<boolean>>
  setRegionCompileRequested: Dispatch<SetStateAction<boolean>>
  setManualCompileRequested: Dispatch<SetStateAction<boolean>>
  setCompileTrigger: Dispatch<SetStateAction<CompileTrigger | undefined>>
  setData: Dispatch<SetStateAction<CompileResponseData | undefined>>
  setFirstRenderDone: Dispatch<SetStateAction<() => void>>
  setDeliveryLatencies: Dispatch<SetStateAction<DeliveryLatencies>>
  setError: Dispatch<SetStateAction<string | undefined>>
  setCompileResult: Dispatch<SetStateAction<CompileResult | undefined>>
  cleanupCompileResult: () => void
  signal: AbortSignal
  openDocs: OpenDocuments
  clsiServerId: string | null
  error: Error | undefined
  timer: number
  defaultOptions: CompileOptions
  debouncedAutoCompile: DebouncedFunc<() => void>
  getRootDocInfo: () => RootDocInfo
  getTopVisiblePosition: () => TopVisiblePosition | null
  // VOR compile options to add to a request (see
  // features/pdf-preview/hooks/use-vor-compile); none by default
  getVorOptions: (options: CompileOptions) => VorCompileOptions = () => ({})
  socket: Socket

  constructor({
    compilingRef,
    projectId,
    setChangedAt,
    setCompiling,
    setRegionCompileRequested,
    setManualCompileRequested,
    setCompileTrigger,
    setData,
    setFirstRenderDone,
    setDeliveryLatencies,
    setError,
    setCompileResult,
    cleanupCompileResult,
    signal,
    openDocs,
    getRootDocInfo,
    getTopVisiblePosition,
    socket,
  }: {
    compilingRef: React.MutableRefObject<boolean>
    projectId: string
    setChangedAt: Dispatch<SetStateAction<number>>
    setCompiling: Dispatch<SetStateAction<boolean>>
    setRegionCompileRequested: Dispatch<SetStateAction<boolean>>
    setManualCompileRequested: Dispatch<SetStateAction<boolean>>
    setCompileTrigger: Dispatch<SetStateAction<CompileTrigger | undefined>>
    setData: Dispatch<SetStateAction<CompileResponseData | undefined>>
    setFirstRenderDone: Dispatch<SetStateAction<() => void>>
    setDeliveryLatencies: Dispatch<SetStateAction<DeliveryLatencies>>
    setError: Dispatch<SetStateAction<string | undefined>>
    setCompileResult: Dispatch<SetStateAction<CompileResult | undefined>>
    cleanupCompileResult: () => void
    signal: AbortSignal
    openDocs: OpenDocuments
    getRootDocInfo: () => RootDocInfo
    getTopVisiblePosition: () => TopVisiblePosition | null
    socket: Socket
  }) {
    this.compilingRef = compilingRef
    this.projectId = projectId
    this.setChangedAt = setChangedAt
    this.setCompiling = setCompiling
    this.setRegionCompileRequested = setRegionCompileRequested
    this.setManualCompileRequested = setManualCompileRequested
    this.setCompileTrigger = setCompileTrigger
    this.setData = setData
    this.setFirstRenderDone = setFirstRenderDone
    this.setDeliveryLatencies = setDeliveryLatencies
    this.setError = setError
    this.setCompileResult = setCompileResult
    this.cleanupCompileResult = cleanupCompileResult
    this.signal = signal
    this.openDocs = openDocs
    this.getRootDocInfo = getRootDocInfo
    this.getTopVisiblePosition = getTopVisiblePosition
    this.socket = socket

    this.clsiServerId = null
    this.error = undefined
    this.timer = 0
    this.defaultOptions = {
      draft: false,
      optimizedCompiles: false,
      stopOnFirstError: false,
    }

    this.debouncedAutoCompile = debounce(
      () => {
        this.compile({
          isAutoCompileOnChange: true,
          compileTrigger: 'auto-compile',
        })
      },
      AUTO_COMPILE_DEBOUNCE,
      {
        maxWait: AUTO_COMPILE_MAX_WAIT,
      }
    )
  }

  // The main "compile" function.
  // Call this directly to run a compile now, otherwise call debouncedAutoCompile.
  async compile(options: CompileOptions = {}) {
    options = { ...this.defaultOptions, ...options }

    if (options.isAutoCompileOnLoad && getMeta('ol-preventCompileOnLoad')) {
      return
    }

    Object.assign(options, this.getVorOptions(options))

    // set "compiling" to true (in the React component's state), and return if it was already true
    const wasCompiling = this.compilingRef.current
    this.setCompiling(true)

    if (wasCompiling) {
      if (options.isAutoCompileOnChange) {
        this.debouncedAutoCompile()
      }
      return
    }

    this.setCompileResult({
      status: 'compiling',
      isAutoCompileOnChange: !!options.isAutoCompileOnChange,
    })

    // what this compile was asked for, known before the response says what
    // it produced; a request dropped above leaves the one in flight alone
    this.setRegionCompileRequested(options.vorEndPage !== undefined)
    this.setManualCompileRequested(Boolean(options.isManualCompile))
    this.setCompileTrigger(options.compileTrigger)

    try {
      await this.openDocs.awaitBufferedOps(
        signalWithTimeout(this.signal, PENDING_OP_MAX_WAIT)
      )

      // reset values
      this.setChangedAt(0) // TODO: wait for doc:saved?

      const params = this.buildCompileParams(options)

      const t0 = performance.now()

      const { rootDocId, rootResourcePath } = this.getRootDocInfo()
      const topVisiblePosition = isSplitTestEnabled('compile-visible-region')
        ? this.getTopVisiblePosition()
        : null

      const asyncCompile = !!this.socket.supportsAsyncCompile
      const body = {
        // No rootDoc_id where history owns the file tree: the id is a pathname
        // there, and `rootResourcePath` names the root doc either way.
        ...(fileTreeIsInHistory() ? {} : { rootDoc_id: rootDocId }),
        rootResourcePath,
        draft: options.draft,
        optimizedCompiles: options.optimizedCompiles,
        check: 'silent', // NOTE: 'error' and 'validate' are possible, but unused
        // use incremental compile for all users but revert to a full compile
        // if there was previously a server error
        incrementalCompilesEnabled: !this.error,
        stopOnFirstError: options.stopOnFirstError,
        editorId: EDITOR_SESSION_ID,
        topVisiblePosition: topVisiblePosition ?? undefined,
        vor: options.vor,
        vorEndPage: options.vorEndPage,
        vorViewPage: options.vorViewPage,
        checkpointing: options.checkpointing,
        async: asyncCompile || undefined,
      }

      const compileUrl = `/project/${this.projectId}/compile?${params}`
      let data: CompileResponseData = await postJSON(compileUrl, {
        body,
        signal: this.signal,
      })
      if (asyncCompile && data.status === 'pending') {
        const compileAgainAt = performance.now() + COMPILE_DELAY_MS
        data = await this.waitForBuild(data)
        // compile once more, as web does when clsi is unavailable for a sync
        // compile
        if (data.status === 'unavailable') {
          await new Promise(resolve =>
            setTimeout(resolve, compileAgainAt - performance.now())
          )
          data = await postJSON(compileUrl, { body, signal: this.signal })
          if (data.status === 'pending') data = await this.waitForBuild(data)
        }
      }

      const compileTimeClientE2E = Math.ceil(performance.now() - t0)
      const { deliveryLatencies, firstRenderDone } = trackPdfDownload(
        data,
        compileTimeClientE2E,
        t0
      )
      this.setDeliveryLatencies(() => deliveryLatencies)
      this.setFirstRenderDone(() => firstRenderDone)

      // unset the error before it's set again later, so that components are recreated and events are tracked
      this.setError(undefined)

      data.options = {
        ...options,
        rootResourcePath,
      }
      data.rootDocId = rootDocId
      if (data.clsiServerId) {
        this.clsiServerId = data.clsiServerId
      }
      this.setData(data)
      return data
    } catch (error: any) {
      debugConsole.error(error)
      this.cleanupCompileResult()
      const status = error.info?.statusCode === 429 ? 'rate-limited' : 'error'
      this.setError(status)
      this.setCompileResult({
        status,
        isAutoCompileOnChange: !!options.isAutoCompileOnChange,
      })
    } finally {
      this.setCompiling(false)
    }
  }

  async waitForBuild(data: CompileResponseData) {
    let answer = data
    // clsi answers at once when the build changed since
    let { stateVersion } = data
    // a socket that is not connected would only answer once reconnected, and
    // it may have reconnected to a real-time pod without async compiles
    while (this.socket.socket?.connected && this.socket.supportsAsyncCompile) {
      const realTimeAnswer = await this.waitForBuildViaRealTime(
        data,
        stateVersion
      )
      if (!realTimeAnswer) break
      answer = realTimeAnswer
      // a pending answer brings news of the build, unless real-time gave up
      if (answer.status !== 'pending' || answer.stateVersion == null) break
      stateVersion = answer.stateVersion
    }
    if (answer.status === 'pending') {
      answer = await this.pollForBuild(data, stateVersion)
    }
    if (answer.status === 'expired') {
      // clsi has no answer for the build
      answer.status = 'unavailable'
    }
    return { ...data, ...answer }
  }

  waitForBuildViaRealTime(
    data: CompileResponseData,
    stateVersion: number | undefined
  ): Promise<CompileResponseData | undefined> {
    return new Promise(resolve => {
      const done = (answer?: CompileResponseData) => {
        clearTimeout(timeout)
        this.socket.removeListener('disconnect', giveUp)
        this.signal.removeEventListener('abort', giveUp)
        resolve(answer)
      }
      // poll web instead; an aborted compile drops the listeners and timer
      // here, and its poll never settles
      const giveUp = () => done()
      const timeout = setTimeout(
        giveUp,
        WAIT_FOR_COMPILE_VIA_REAL_TIME_TIMEOUT_MS
      )
      this.socket.on('disconnect', giveUp)
      this.signal.addEventListener('abort', giveUp)
      this.socket.emit(
        'waitForCompile',
        data.buildId,
        data.compileGroup,
        data.compileBackendClass,
        data.clsiServerId,
        stateVersion,
        (err, newData) => {
          if (err) {
            debugConsole.error(err)
            done()
          } else {
            done(newData)
          }
        }
      )
    })
  }

  async pollForBuild(
    {
      buildId,
      clsiServerId,
      compileGroup,
      compileBackendClass,
    }: CompileResponseData,
    stateVersion: number | undefined
  ) {
    let nFailed = 0
    while (true) {
      try {
        const answer: CompileResponseData = await postJSON(
          `/project/${this.projectId}/build/${buildId}/wait-for-compile`,
          {
            body: {
              clsiServerId,
              compileGroup,
              compileBackendClass,
              stateVersion,
            },
            signal: signalWithTimeout(
              this.signal,
              WAIT_FOR_COMPILE_POLL_TIMEOUT_MS
            ),
          }
        )
        if (answer.status !== 'pending') return answer
        stateVersion = answer.stateVersion ?? stateVersion
        nFailed = 0
      } catch (err) {
        nFailed++
        // an aborted poll never settles: postJSON drops the abort error
        if (
          // web turned the wait away, it will do so again
          (err instanceof FetchError && (err.response?.status ?? 500) < 500) ||
          nFailed >= WAIT_FOR_COMPILE_POLL_ATTEMPTS
        ) {
          throw err
        }
        debugConsole.error(err)
        await new Promise(resolve => setTimeout(resolve, nFailed * 1000))
      }
    }
  }

  // build the query parameters added to post-compile requests
  buildPostCompileParams() {
    const params = new URLSearchParams()

    // the id of the CLSI server that processed the previous compile request
    if (this.clsiServerId) {
      params.set('clsiserverid', this.clsiServerId)
    }

    return params
  }

  // build the query parameters for the compile request
  buildCompileParams(options: CompileOptions) {
    const params = new URLSearchParams()

    // note: no clsiserverid query param is set on "compile" requests,
    // as this is added in the backend by the web api

    // tell the server whether this is an automatic or manual compile request
    if (options.isAutoCompileOnLoad || options.isAutoCompileOnChange) {
      params.set('auto_compile', 'true')
    }

    if (options.compileModeSetting) {
      params.set('compile_mode_setting', options.compileModeSetting)
    }

    if (options.compileTrigger) {
      params.set('compile_trigger', options.compileTrigger)
    }

    // use the feature flag to enable PDF caching
    if (enablePdfCaching) {
      params.set('enable_pdf_caching', 'true')
    }

    // use the feature flag to enable "file line errors"
    if (searchParams.get('file_line_errors') === 'true') {
      params.set('file_line_errors', 'true')
    }

    return params
  }

  // send a request to stop the current compile
  stopCompile() {
    // NOTE: no stoppingCompile state, as this should happen fairly quickly
    // and doesn't matter if it runs twice.

    const params = this.buildPostCompileParams()

    return postJSON(`/project/${this.projectId}/compile/stop?${params}`, {
      signal: this.signal,
    })
      .catch(error => {
        debugConsole.error(error)
        this.setError('error')
      })
      .finally(() => {
        this.setCompiling(false)
      })
  }

  // send a request to clear the cache
  clearCache() {
    const params = this.buildPostCompileParams()

    return deleteJSON(`/project/${this.projectId}/output?${params}`, {
      signal: this.signal,
    }).catch(error => {
      debugConsole.error(error)
      this.setError('clear-cache')
    })
  }

  setOption<Key extends keyof CompileOptions>(
    option: Key,
    value: CompileOptions[Key]
  ) {
    this.defaultOptions[option] = value
  }
}
