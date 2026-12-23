// owner item D (2026-12-23): Feedback section on /user/settings.
// The main text is a small built-in WYSIWYG (contenteditable + execCommand
// toolbar); submissions are e-mailed to the instance admin address with any
// attached files appended. Deliberately NOT the channel for questions about
// LaTeX/Typst language support — the copy says so in plain terms.
import { useRef, useState } from 'react'
import MaterialIcon from '@/shared/components/material-icon'
import type { ChangeEvent, FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import getMeta from '@/utils/meta'

const TOOLBAR: { cmd: string; label: string; title: string }[] = [
  { cmd: 'bold', label: 'B', title: 'bold' },
  { cmd: 'italic', label: 'I', title: 'italic' },
  { cmd: 'underline', label: 'U', title: 'underline' },
  { cmd: 'insertUnorderedList', label: '•—', title: 'bullet list' },
  { cmd: 'insertOrderedList', label: '1.', title: 'numbered list' },
  { cmd: 'removeFormat', label: '⌫', title: 'clear formatting' },
]

const MAX_TOTAL_ATTACHMENT_BYTES = 10 * 1024 * 1024

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`
  return `${(n / (1024 * 1024)).toFixed(1)} MiB`
}

function FeedbackSection() {
  const { t } = useTranslation()
  const bodyRef = useRef<HTMLDivElement>(null)
  const [subject, setSubject] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const runCommand = (cmd: string) => {
    // execCommand keeps the selection inside the contenteditable; the browser
    // maintains undo history for us.
    document.execCommand(cmd)
    bodyRef.current?.focus()
  }

  const onPickFiles = (ev: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(ev.target.files ?? [])
    setFiles(prev => {
      const merged = [...prev, ...picked]
      // de-dupe by name+size, cap at 6 files / 10 MiB total
      const seen = new Set<string>()
      const kept: File[] = []
      let total = 0
      for (const f of merged) {
        const key = `${f.name}:${f.size}`
        if (seen.has(key)) continue
        seen.add(key)
        if (kept.length >= 6) break
        if (total + f.size > MAX_TOTAL_ATTACHMENT_BYTES) continue
        total += f.size
        kept.push(f)
      }
      return kept
    })
    ev.target.value = ''
  }

  const onSubmit = async (ev: FormEvent) => {
    ev.preventDefault()
    setNotice(null)
    const bodyHtml = bodyRef.current?.innerHTML ?? ''
    if (!subject.trim()) {
      setNotice({ kind: 'err', text: t('feedback_subject_required') })
      return
    }
    const fd = new FormData()
    fd.append('subject', subject.trim())
    fd.append('body', bodyHtml)
    for (const f of files) fd.append('attachments', f, f.name)
    setBusy(true)
    try {
      const res = await fetch('/user/feedback', {
        method: 'POST',
        body: fd,
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'X-CSRF-TOKEN': (getMeta('ol-csrfToken') as string) || '' },
      })
      if (res.ok) {
        setNotice({ kind: 'ok', text: t('feedback_sent') })
        setSubject('')
        setFiles([])
        if (bodyRef.current) bodyRef.current.innerHTML = ''
        return
      }
      let message = t('feedback_error')
      try {
        const payload = (await res.json()) as { error?: string }
        if (payload.error === 'feedback_subject_required') message = t('feedback_subject_required')
        else if (payload.error === 'feedback_body_required') message = t('feedback_body_required')
        else if (payload.error === 'feedback_rate_limited') message = t('feedback_rate_limited')
      } catch {
        // non-JSON body: keep the generic message
      }
      setNotice({ kind: 'err', text: message })
    } catch {
      setNotice({ kind: 'err', text: t('feedback_error') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h3><MaterialIcon type="rate_review" />{t('feedback')}</h3>
      <p className="ol-feedback-disclaimer">{t('feedback_disclaimer')}</p>
      <form onSubmit={onSubmit} className="ol-feedback-form">
        <label htmlFor="ol-feedback-subject">{t('feedback_subject')}</label>
        <input
          id="ol-feedback-subject"
          type="text"
          maxLength={200}
          value={subject}
          onChange={ev => setSubject(ev.target.value)}
          required
        />
        <label htmlFor="ol-feedback-body">{t('feedback_body')}</label>
        <div className="ol-feedback-toolbar" role="toolbar" aria-label={t('feedback_body')}>
          {TOOLBAR.map(b => (
            <button
              key={b.cmd}
              type="button"
              title={b.title}
              aria-label={b.title}
              onMouseDown={ev => ev.preventDefault()}
              onClick={() => runCommand(b.cmd)}
            >
              {b.label}
            </button>
          ))}
        </div>
        <div
          id="ol-feedback-body"
          ref={bodyRef}
          className="ol-feedback-body"
          contentEditable
          role="textbox"
          aria-multiline="true"
          data-placeholder={t('feedback_body_placeholder')}
          suppressContentEditableWarning
        />
        <label htmlFor="ol-feedback-files">{t('feedback_attachments')}</label>
        <input
          id="ol-feedback-files"
          type="file"
          multiple
          onChange={onPickFiles}
        />
        {files.length > 0 && (
          <ul className="ol-feedback-files">
            {files.map((f, i) => (
              <li key={`${f.name}:${f.size}:${i}`}>
                {f.name} <span className="ol-feedback-files-size">({formatBytes(f.size)})</span>
                <button
                  type="button"
                  aria-label={t('feedback_attachment_remove')}
                  onClick={() => setFiles(prev => prev.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        {notice && (
          <p className={notice.kind === 'ok' ? 'ol-feedback-ok' : 'ol-feedback-err'} role="status">
            {notice.text}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {t('feedback_send')}
        </button>
      </form>
    </>
  )
}

export default FeedbackSection