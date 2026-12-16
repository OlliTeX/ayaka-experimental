/**
 * The composer's model picker — repurposed (owner request 2026-12-16) to
 * open the shared "Select LLM Model" dialog instead of the old inline
 * popover. The dialog is the canonical model-selection surface: per-task
 * selection over the same site + BYO-provider data (/project/:id/llm/models),
 * friendly labels, and it is kept in sync live across surfaces.
 *
 * The legacy per-browser model-preference store (model-preference.ts) is
 * still read by chat-view.tsx when sending requests; '' = lane default, so
 * the dialog's selection governs the workbench chat unless an override was
 * stored previously.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import OLIconButton from '@/shared/components/ol/ol-icon-button'
import { flatGhost, muted } from './themed'
import LLMModelSelectModal from '../../../../llm/frontend/js/components/llm-model-select-modal'

export default function ModelPicker() {
  const { t } = useTranslation()
  const [modalOpen, setModalOpen] = useState(false)
  return (
    <div className="d-inline-flex align-items-center position-relative">
      <OLIconButton
        icon="psychology"
        variant="ghost"
        style={{ ...flatGhost, ...muted }}
        accessibilityLabel={t('choose_model_and_effort', 'Choose model and reasoning effort')}
        onClick={() => setModalOpen(true)}
      />
      <LLMModelSelectModal show={modalOpen} onHide={() => setModalOpen(false)} />
    </div>
  )
}
