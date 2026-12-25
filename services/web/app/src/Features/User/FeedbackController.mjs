/**
 * FeedbackController — owner item D (2026-12-23): the /user/settings
 * "Feedback" form. Submissions are delivered BY EMAIL to the instance admin
 * address (Settings.adminEmail, env ADMIN_EMAIL), with any attached files
 * appended as MIME attachments. Nothing is persisted server-side.
 *
 * The form explicitly states that it is NOT the channel for questions about
 * LaTeX/Typst language support (client-side copy; see feedback-section.tsx).
 */
import multer from 'multer'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import EmailSender from '../Email/EmailSender.mjs'
import { RateLimiter } from '../../infrastructure/RateLimiter.mjs'
import RateLimiterMiddleware from '../Security/RateLimiterMiddleware.mjs'
import {
  multerUploadHandler,
  multerErrorHandler,
} from '../../infrastructure/Multer.mjs'

const rateLimiters = {
  feedback: new RateLimiter('user-feedback', {
    points: 5,
    duration: 15 * 60,
  }),
}

const MAX_SUBJECT_LENGTH = 200
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
const MAX_ATTACHMENTS = 6

// Tags the WYSIWYG main text may contribute to the email HTML. Anything else
// is unwrapped (its text content survives); attributes survive only where
// noted. The result is only ever rendered inside an email client, but we keep
// the allowlist tight regardless.
const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'hr',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'strike',
  'ul',
  'ol',
  'li',
  'blockquote',
  'code',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'a',
])
const VOID_TAGS = new Set(['br', 'hr'])

/**
 * Allowlist-sanitise user-supplied WYSIWYG HTML for email delivery.
 *
 * @param {string} html raw markup from the contenteditable field
 * @returns {string} markup limited to ALLOWED_TAGS (plus safe a[href])
 */
export function sanitizeFeedbackHtml(html) {
  const source = String(html ?? '')
  let out = ''
  // strip comments wholesale
  const withoutComments = source.replace(/<!--[\s\S]*?-->/g, '')
  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g
  let lastIndex = 0
  let match
  while ((match = tagRe.exec(withoutComments)) !== null) {
    out += withoutComments.slice(lastIndex, match.index)
    lastIndex = tagRe.lastIndex
    const closing = match[0].startsWith('</')
    const tag = match[1].toLowerCase()
    const attrText = match[2] ?? ''
    if (!ALLOWED_TAGS.has(tag)) continue
    if (closing) {
      if (VOID_TAGS.has(tag)) continue
      out += `</${tag}>`
      continue
    }
    if (tag === 'a') {
      const href = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrText)
      const url = href ? (href[1] ?? href[2] ?? '') : ''
      if (/^(https?:|mailto:)/i.test(url)) {
        out += `<a href="${url.replace(/"/g, '&quot;')}">`
        continue
      }
      continue // drop unsafe anchors entirely, text survives
    }
    out += `<${tag}>`
  }
  out += withoutComments.slice(lastIndex)
  return out
}

/**
 * Plain-text fallback for the same content (and for the log line).
 *
 * @param {string} html sanitised markup
 * @returns {string} text without markup
 */
export function htmlToText(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-4]|li|blockquote|pre|div)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '  - ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// multerUploadHandler() returns a multer INSTANCE; .array() produces the
// actual middleware (same pattern as ProjectUploadController's .single()).
const upload = multerUploadHandler({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_ATTACHMENT_BYTES,
    files: MAX_ATTACHMENTS,
  },
})
const uploadMiddleware = upload.array('attachments', MAX_ATTACHMENTS)

/**
 * POST /user/feedback — multipart body with fields `subject` and `body`
 * (WYSIWYG HTML) plus up to MAX_ATTACHMENTS files in `attachments`.
 */
async function submitFeedback(req, res) {
  const subject = String(req.body?.subject ?? '').trim().slice(0, MAX_SUBJECT_LENGTH)
  const bodyHtml = sanitizeFeedbackHtml(String(req.body?.body ?? ''))
  const bodyText = htmlToText(bodyHtml)
  const files = Array.isArray(req.files) ? req.files : []

  if (!subject) {
    return res.status(400).json({ error: 'feedback_subject_required' })
  }
  if (!bodyText && files.length === 0) {
    return res.status(400).json({ error: 'feedback_body_required' })
  }

  const user = req.user ?? {}
  // Owner request 2026-12-25: the feedback mail must identify the author. The
  // user schema has first_name/last_name/email (no `fullName`/`username`), so
  // derive the display name from those instead of falling back to a placeholder.
  const fullName = [user.first_name, user.last_name]
    .filter(Boolean)
    .join(' ')
    .trim()
  const fromLabel =
    fullName || user.email || (user._id ? `user ${user._id}` : 'unknown user')
  const meta = [
    `From: ${escapeHtml(fromLabel)}`,
    user.email ? `Email: ${escapeHtml(user.email)}` : null,
    user._id ? `User id: ${escapeHtml(user._id)}` : null,
    files.length
      ? `Attachments: ${files.map(f => f.originalname || f.filename).join(', ')}`
      : 'Attachments: none',
  ]
    .filter(Boolean)
    .join('<br>')

  const html = `<div>${meta}</div><hr>${bodyHtml}`
  const text = [
    `From: ${fromLabel}`,
    user.email ? `Email: ${user.email}` : '',
    user._id ? `User id: ${user._id}` : '',
  ]
    .filter(Boolean)
    .join('\n')
    .concat('\n\n', bodyText)

  try {
    await EmailSender.promises.sendEmail(
      {
        to: Settings.adminEmail,
        replyTo: user.email || undefined,
        subject: `[feedback] ${subject}`,
        html,
        text,
        attachments: files.map(f => ({
          filename: f.originalname || f.filename || 'attachment',
          content: f.buffer,
        })),
      },
      'user-feedback'
    )
  } catch (err) {
    logger.error({ err, userId: user._id }, 'feedback email failed')
    return res.status(500).json({ error: 'feedback_send_failed' })
  }

  logger.info(
    { userId: user._id, subject, attachments: files.length },
    'user feedback submitted'
  )
  return res.json({ success: true })
}

// Express 4's Route.post() rejects array handlers, so the chain is exported
// both as a spreadable list and as individual functions.
export const feedbackMiddleware = [
  RateLimiterMiddleware.rateLimit(rateLimiters.feedback),
  uploadMiddleware,
]

export const feedbackErrorHandler = multerErrorHandler

export default {
  submitFeedback,
  feedbackMiddleware,
  feedbackErrorHandler,
  sanitizeFeedbackHtml,
  htmlToText,
}