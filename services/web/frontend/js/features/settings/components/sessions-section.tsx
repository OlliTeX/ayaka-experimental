import { useCallback, useEffect, useState } from 'react'
import MaterialIcon from '@/shared/components/material-icon'
import { useTranslation } from 'react-i18next'
import OLButton from '@/shared/components/ol/ol-button'

type SessionRow = { ip: string; created: string }

/**
 * owner review 2026-12-22 r2 (H): the session tables that used to live
 * behind a link to /user/sessions are part of the /user/settings switcher
 * now. The page content stays server-rendered at /user/sessions; this
 * section fetches that HTML same-origin and re-renders the tables in the
 * template's table style, so there is one visual language and no extra
 * navigation hop.
 */
function SessionsSection() {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [current, setCurrent] = useState<SessionRow[]>([])
  const [other, setOther] = useState<SessionRow[]>([])
  const [csrf, setCsrf] = useState('')
  const [clearing, setClearing] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(false)
    try {
      const html = await fetch('/user/sessions', { credentials: 'same-origin' }).then(r => r.text())
      const doc = new DOMParser().parseFromString(html, 'text/html')
      const rows = (table: Element | null): SessionRow[] =>
        table
          ? [...table.querySelectorAll('tr')].filter(tr => tr.querySelector('td')).map(tr => {
              const cells = [...tr.querySelectorAll('td')]
              return { ip: cells[0]?.textContent?.trim() || '', created: cells[1]?.textContent?.trim() || '' }
            })
          : []
      // the view renders one table under each heading; the other-sessions
      // table is nested inside the clear form, so walk siblings until a
      // table is reachable rather than assuming the next sibling
      const heads = [...doc.querySelectorAll('h3')]
      const tableAfter = (label: string): Element | null => {
        const h = heads.find(x => x.textContent?.trim() === label)
        if (!h) return null
        let el: Element | null = h.nextElementSibling
        while (el && !el.querySelector('table') && el.tagName !== 'TABLE') el = el.nextElementSibling
        return el ? el.querySelector('table') || el : null
      }
      setCurrent(rows(tableAfter(t('current_session'))))
      setOther(rows(tableAfter(t('other_sessions'))))
      setCsrf(doc.querySelector<HTMLInputElement>('input[name="_csrf"]')?.value || '')
      setLoading(false)
    } catch {
      setError(true)
      setLoading(false)
    }
    // t is stable per language; refetching on language switch is correct
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const clearSessions = async () => {
    setClearing(true)
    try {
      await fetch('/user/sessions/clear', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'csrf-token': csrf, 'content-type': 'application/json' },
      })
      await load()
    } finally {
      setClearing(false)
    }
  }

  const table = (rows: SessionRow[], empty: string) =>
    rows.length === 0 ? (
      <p className="text-center">{empty}</p>
    ) : (
      <table className="table table-striped">
        <thead>
          <tr>
            <th>{t('ip_address')}</th>
            <th>{t('session_created_at')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              <td>{row.ip}</td>
              <td>{row.created}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )

  return (
    <>
      <h3><MaterialIcon type="schedule" />{t('sessions')}</h3>
      {loading && <p className="text-muted">{t('loading')}</p>}
      {error && <p className="text-danger">{t('error_performing_request')}</p>}
      {!loading && !error && (
        <>
          <h3><MaterialIcon type="person" />{t('current_session')}</h3>
          {table(current, t('no_other_sessions'))}
          <h3><MaterialIcon type="history" />{t('other_sessions')}</h3>
          <p className="small">{t('clear_sessions_description')}</p>
          {other.length > 0 && (
            <OLButton variant="primary" size="sm" onClick={() => void clearSessions()} disabled={clearing}>
              {clearing ? t('processing') : t('clear_sessions')}
            </OLButton>
          )}
        </>
      )}
    </>
  )
}

export default SessionsSection