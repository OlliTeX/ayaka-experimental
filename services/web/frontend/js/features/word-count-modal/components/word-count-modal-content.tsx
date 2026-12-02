import { useTranslation } from 'react-i18next'
import {
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import { WordCountClient } from './word-count-client'
import SplitTestBadge from '@/shared/components/split-test-badge'
import { useEffect, useState } from 'react'
import { useEditorAnalytics } from '@/shared/hooks/use-editor-analytics'
import { useProjectSettingsContext } from '@/features/ide-settings/context/project-settings-context'
import { getWordCountWorkerClient } from '@/features/word-count-modal/utils/word-count-worker-client'
import type { SelectedWordCountResult } from '@/features/word-count-modal/utils/count-words-in-selection'
import { getPendingSelection } from '@/features/word-count-modal/utils/word-count-selection'
import { debugConsole } from '@/utils/debugging'

/**
 * The Selection section. Shown ONLY when the File → Word count action
 * captured a non-empty editor selection; the whole-document count above
 * always remains.
 *
 * The lezer-based countWordsInSelection counts words, headings,
 * sentences, inline/display math within the captured selection text.
 */
function SelectionCountSection() {
  const { t } = useTranslation()
  const { spellCheckLanguage } = useProjectSettingsContext()
  const selection = getPendingSelection()

  const [data, setData] = useState<SelectedWordCountResult | null>(null)

  // The selection count is computed in the same Web Worker as the file count,
  // so a large selection never blocks the editor's main thread. It covers the
  // captured selection text only (words, sentences, headers, inline/display
  // math), parsed standalone with no \input/\include walk.
  useEffect(() => {
    if (!selection) {
      setData(null)
      return
    }
    let cancelled = false
    const full = selection.text
    const locale = spellCheckLanguage?.replace(/_/, '-')
    getWordCountWorkerClient()
      .countSelection(full, 0, full.length, locale)
      .then(result => {
        if (!cancelled) setData(result)
      })
      .catch(error => {
        if (cancelled) return
        debugConsole.error(error)
        setData(null)
      })
    return () => {
      cancelled = true
    }
  }, [selection, spellCheckLanguage])

  if (!selection || !data) return null

  const rows = [
    {
      key: 'words',
      label: t('wc_selection_words'),
      value: data.totalWords,
    },
    {
      key: 'sentences',
      label: t('wc_selection_sentences'),
      value: data.sentences,
    },
    {
      key: 'headers',
      label: t('wc_selection_headers'),
      value: data.headers,
    },
    {
      key: 'math-inline',
      label: t('wc_selection_math_inline'),
      value: data.mathInline,
    },
    {
      key: 'math-display',
      label: t('wc_selection_math_display'),
      value: data.mathDisplay,
    },
  ]

  return (
    <div
      data-testid="word-count-selection"
      className="word-count-selection"
      style={{ marginBottom: 8 }}
    >
      <div style={{ fontWeight: 600, marginBottom: 4 }}>
        {t('wc_selection')}
      </div>
      {rows.map(row => (
        <div
          key={row.key}
          className="float-row"
          data-testid={`word-count-selection-${row.key}`}
          style={{ display: 'flex', justifyContent: 'space-between' }}
        >
          <span>{row.label}:</span>
          <span>{new Intl.NumberFormat().format(row.value)}</span>
        </div>
      ))}
    </div>
  )
}

// NOTE: this component is only mounted when the modal is open
export default function WordCountModalContent({
  handleHide,
}: {
  handleHide: () => void
}) {
  const { t } = useTranslation()

  const { sendEvent } = useEditorAnalytics()

  useEffect(() => {
    // record when the word count modal is opened
    sendEvent('word-count-opened', {
      // the document count is now always the client-side,
      // current-file count (see WordCountClient), so mode is fixed.
      mode: 'client',
    })
  }, [sendEvent])

  return (
    <>
      <OLModalHeader>
        <OLModalTitle>
          {t('word_count_lower')}{' '}
          <SplitTestBadge
            splitTestName="word-count-client"
            displayOnVariants={['enabled']}
          />
        </OLModalTitle>
      </OLModalHeader>

      <OLModalBody>
        <WordCountClient />
        {getPendingSelection() ? (
          <div
            style={{
              marginTop: 8,
              borderTop: '1px solid var(--border-divider-themed, #d0d5dd)',
            }}
          >
            <SelectionCountSection />
          </div>
        ) : null}
      </OLModalBody>

      <OLModalFooter>
        <OLButton variant="secondary" onClick={handleHide}>
          {t('close')}
        </OLButton>
      </OLModalFooter>
    </>
  )
}
