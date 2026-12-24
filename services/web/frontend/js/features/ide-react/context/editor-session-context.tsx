import {
  createContext,
  FC,
  PropsWithChildren,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import { Trans, useTranslation } from 'react-i18next'
import {
  type EditorSession,
  offlineModeAvailable,
} from '@/infrastructure/offline-mode'
import {
  AnotherVersionKeptError,
  VersionNotRecordedError,
} from '@/infrastructure/offline-mode-session-storage'
import {
  ClaimFailedError,
  UnsupportedBrowserError,
  detachedEditorSession,
  memoryEditorSession,
  settleEditorSession,
  claimTabEditorSession,
  TabStorageRefusedError,
  TabStorageRefusedOverWorkError,
} from '@/features/ide-react/editor/history-ot-client-id'
import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'
import LoadingBranded from '@/shared/components/loading-branded'
import { LoadingUI } from '@/features/ide-react/components/loading'
import OLButton from '@/shared/components/ol/ol-button'
import useWaitForI18n from '@/shared/hooks/use-wait-for-i18n'
import useThemedPage from '@/shared/hooks/use-themed-page'
import { useDetachContext } from '@/shared/context/detach-context'
import { debugConsole } from '@/utils/debugging'
import getMeta from '@/utils/meta'

/** This editor's session, settled before anything below renders: the socket handshake carries its id. */
export const EditorSessionContext = createContext<EditorSession | undefined>(
  undefined
)

function inTests() {
  return process.env.NODE_ENV === 'test' || Boolean(window.Cypress)
}

/** Where offline mode keeps the id, so settling it is a stage of its own. */
function offlineModeNeedsSetUp(): boolean {
  return offlineModeAvailable() && fileTreeIsInHistory()
}

/** Why the session could not be settled. */
type Failure =
  | 'claim'
  | 'kept'
  | 'session-storage'
  | 'tab-refused'
  | 'tab-refused-over-work'
  | 'unsupported-browser'

function failureOf(err: unknown): Failure {
  if (err instanceof ClaimFailedError) return 'claim'
  if (err instanceof AnotherVersionKeptError) return 'kept'
  if (err instanceof UnsupportedBrowserError) return 'unsupported-browser'
  if (err instanceof TabStorageRefusedOverWorkError) {
    return 'tab-refused-over-work'
  }
  if (
    err instanceof TabStorageRefusedError ||
    err instanceof VersionNotRecordedError
  ) {
    return 'tab-refused'
  }
  return 'session-storage'
}

/**
 * Settles the id, as a loading stage ahead of the connection. Going without offline
 * mode is the user's call, offered once a retry has failed too: a slow answer from
 * storage is usually temporary, and nothing would be kept on the device. Not when the
 * developer kept what another version stored: going on would write over it. Nor where
 * sessionStorage cannot be read: going without keeps the tab's work there, unchecked.
 *
 * Where sessionStorage refuses the tab's work, going without keeping changes is offered
 * the same way, as nothing would be kept at all. Not where the tab already has edits
 * recorded there: going on would get them into history twice. If the editor sent them,
 * sessionStorage could not record that it had, so the next load would send them again.
 * If it left them out, the user may make them again, and a later load would send the
 * recorded ones on top.
 */
export const EditorSessionProvider: FC<PropsWithChildren> = ({ children }) => {
  const { t } = useTranslation()
  const i18n = useWaitForI18n()
  // As the editor's own loading screen does: this stage replaces the server's, which is
  // drawn in the user's theme.
  useThemedPage()
  const { role } = useDetachContext()
  const detached = role === 'detached'
  const [editorSession, setEditorSession] = useState<EditorSession | undefined>(
    () => (detached ? detachedEditorSession() : undefined)
  )
  const [attempt, setAttempt] = useState(1)
  const [failed, setFailed] = useState<Failure | false>(false)

  useEffect(() => {
    if (detached) return
    let current = true
    const projectId = getMeta('ol-project_id')
    settleEditorSession(projectId).then(
      settled => {
        if (current) {
          setEditorSession(settled)
          return
        }
        // A page mounts this once, so a session settled after it has gone is a bug, and
        // keeps its id as any claimed id does. Tests mount it again and again, so there
        // it is given back.
        if (!inTests()) {
          throw new Error('an editor id was settled after the editor had gone')
        }
        settled.release()
      },
      err => {
        debugConsole.error(err)
        if (!current) return
        setFailed(failureOf(err))
      }
    )
    return () => {
      current = false
    }
  }, [attempt, detached])

  // While the tab's lock is claimed: a second claim would find it held, by this page.
  const goingWithout = useRef(false)

  const retry = useCallback(() => {
    if (goingWithout.current) return
    setFailed(false)
    setAttempt(value => value + 1)
  }, [])

  const goWithout = useCallback(() => {
    if (goingWithout.current) return
    goingWithout.current = true
    claimTabEditorSession(getMeta('ol-project_id')).then(
      setEditorSession,
      err => {
        goingWithout.current = false
        debugConsole.error(err)
        setFailed(failureOf(err))
      }
    )
  }, [])

  const goWithoutKeeping = useCallback(() => {
    setEditorSession(memoryEditorSession())
  }, [])

  if (editorSession) {
    return (
      <EditorSessionContext.Provider value={editorSession}>
        {children}
      </EditorSessionContext.Provider>
    )
  }

  // The editor's own loading screen is not reached until the session is settled.
  if (i18n.error) {
    return (
      <LoadingUI
        progress={0}
        label={getMeta('ol-loadingText')}
        errorCode="i18n-error"
      />
    )
  }

  // Until translations are in, the error cannot be put into words.
  const showError = failed && i18n.isReady
  const canGoWithout = failed === 'claim' && attempt > 1
  // Retrying cannot bring Web Locks.
  const canRetry = failed !== 'unsupported-browser'
  const canGoWithoutKeeping =
    (failed === 'tab-refused' && attempt > 1) ||
    failed === 'unsupported-browser'

  let error: ReactNode
  if (failed === 'unsupported-browser') {
    error = (
      <Trans
        i18nKey="browser_no_longer_supported_changes_not_kept"
        components={[
          // eslint-disable-next-line jsx-a11y/anchor-has-content,react/jsx-key
          <a href="https://docs.overleaf.com/troubleshooting-and-support/supported-browsers" />,
        ]}
      />
    )
  } else if (failed === 'claim') {
    error = t('offline_mode_could_not_be_set_up')
  } else if (failed === 'kept') {
    error = t('offline_mode_kept_data_from_another_version')
  } else if (failed === 'tab-refused') {
    error = t('tab_storage_refuses_changes')
  } else if (failed === 'tab-refused-over-work') {
    error = t('tab_storage_refuses_changes_it_keeps')
  } else {
    error = t('offline_mode_could_not_read_tab_storage')
  }

  return (
    <div className="loading-screen">
      <LoadingBranded
        loadProgress={0}
        label={getMeta(
          offlineModeNeedsSetUp()
            ? 'ol-loadingOfflineModeText'
            : 'ol-loadingText'
        )}
        hasError={showError}
      />
      {showError && (
        <>
          <p className="loading-screen-error" role="alert">
            {error}
          </p>
          <div className="loading-screen-actions">
            {canRetry && (
              <OLButton variant="primary" onClick={retry}>
                {t('retry')}
              </OLButton>
            )}
            {canGoWithout && (
              <OLButton variant="secondary" onClick={goWithout}>
                {t('continue_without_offline_mode')}
              </OLButton>
            )}
            {canGoWithoutKeeping && (
              <OLButton variant="secondary" onClick={goWithoutKeeping}>
                {t('continue_without_keeping_changes')}
              </OLButton>
            )}
          </div>
          {canGoWithout && (
            <p className="loading-screen-note">
              {t('offline_mode_continue_without_hides_kept_changes')}
            </p>
          )}
          {canGoWithoutKeeping && (
            <p className="loading-screen-note">
              {t('continue_without_keeping_changes_loses_unsent')}
            </p>
          )}
        </>
      )}
    </div>
  )
}

export function useEditorSession(): EditorSession {
  const context = useContext(EditorSessionContext)
  if (!context) {
    throw new Error(
      'useEditorSession is only available inside EditorSessionProvider'
    )
  }
  return context
}

/** Whether this project is one offline mode is for, but the editor is going without it. */
export function useOfflineModeIsOff(): boolean {
  const { durable } = useEditorSession()
  return offlineModeNeedsSetUp() && !durable
}
