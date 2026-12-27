import { memo } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import HotkeysModalBottomText from './hotkeys-modal-bottom-text'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import OLRow from '@/shared/components/ol/ol-row'
import OLCol from '@/shared/components/ol/ol-col'
import { useFeatureFlag } from '@/shared/context/split-test-context'
import { useUserSettingsContext } from '@/shared/context/user-settings-context'

/** owner r21 (F1): render a canonical key string ('mod-shift-f', 'mod-Space')
 *  as the display combination ('Ctrl + Shift + F' / 'Cmd + Shift + F'). */
function formatCombo(ks: string, isMac: boolean): string {
  if (!ks) return ''
  const out: string[] = []
  for (const part of ks.split('-')) {
    if (!part) continue
    const lp = part.toLowerCase()
    if (lp === 'mod' || lp === 'ctrl' || lp === 'control' || lp === 'cmd' || lp === 'meta') {
      out.push(isMac ? 'Cmd' : 'Ctrl')
    } else if (lp === 'shift') {
      out.push('Shift')
    } else if (lp === 'alt') {
      out.push(isMac ? 'Option' : 'Alt')
    } else if (lp === 'space') {
      out.push('Space')
    } else if (lp === 'enter' || lp === 'return') {
      out.push('Enter')
    } else if (lp === 'tab') {
      out.push('Tab')
    } else if (lp === 'escape' || lp === 'esc') {
      out.push('Esc')
    } else if (part.length === 1) {
      out.push(part.toUpperCase())
    } else {
      out.push(part)
    }
  }
  return out.join(' + ')
}

/** owner r21 (F1): modal hotkey row -> rebindable keybinding action id.
 *  Rows without an entry here are not rebindable (no /user/keybind action)
 *  and keep their fixed stock combination. */
const HOTKEY_ACTION_IDS: Record<string, string> = {
  hotkey_find_and_replace: 'find',
  hotkey_compile: 'compile',
  hotkey_undo: 'undo',
  hotkey_redo: 'redo',
  hotkey_toggle_comment: 'toggle-comment',
  hotkey_delete_current_line: 'delete-line',
  hotkey_select_all: 'select-all',
  hotkey_bold_text: 'format-bold',
  hotkey_italic_text: 'format-italics',
  hotkey_autocomplete_menu: 'autocomplete',
  hotkey_toggle_track_changes: 'toggle-track-changes',
}

export default memo(function HotkeysModal({
  animation = true,
  handleHide,
  show,
  isMac = false,
  trackChangesVisible = false,
}: {
  animation?: boolean
  handleHide: () => void
  show: boolean
  isMac?: boolean
  trackChangesVisible?: boolean
}) {
  const { t } = useTranslation()
  const themed = useFeatureFlag('themed-modals')

  const ctrl = isMac ? 'Cmd' : 'Ctrl'

  // owner r21 (F1): populate each rebindable hotkey from the user's personal
  // keybind values (/user/keybind -> userSettings.customKeybindings), falling
  // back to the stock combination when unbound.
  const { userSettings } = useUserSettingsContext()
  const customKeybindings: Record<string, string> =
    (userSettings?.customKeybindings as Record<string, string>) || {}
  const combo = (i18nKey: string, fallback: string): string => {
    const actionId = HOTKEY_ACTION_IDS[i18nKey]
    const ks = actionId ? customKeybindings[actionId] : undefined
    return typeof ks === 'string' && ks.length > 0 ? formatCombo(ks, isMac) : fallback
  }

  return (
    <OLModal
      size="lg"
      onHide={handleHide}
      show={show}
      animation={animation}
      themed={themed}
    >
      <OLModalHeader>
        <OLModalTitle>{t('hotkeys')}</OLModalTitle>
      </OLModalHeader>

      <OLModalBody className="hotkeys-modal">
        <h3>{t('common')}</h3>

        <OLRow>
          <OLCol xs={4}>
            <Hotkey
              combination={combo('hotkey_find_and_replace', `${ctrl} + F`)}
              description={t('hotkey_find_and_replace')}
            />
            <Hotkey
              combination={combo('hotkey_compile', `${ctrl} + Enter`)}
              description={t('hotkey_compile')}
            />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey
              combination={combo('hotkey_undo', `${ctrl} + Z`)}
              description={t('hotkey_undo')}
            />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey
              combination={combo('hotkey_redo', `${ctrl} + Y`)}
              description={t('hotkey_redo')}
            />
          </OLCol>
        </OLRow>

        <h3>{t('navigation')}</h3>

        <OLRow>
          <OLCol xs={4}>
            <Hotkey
              combination={`${ctrl} + Home`}
              description={t('hotkey_beginning_of_document')}
            />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey
              combination={`${ctrl} + End`}
              description={t('hotkey_end_of_document')}
            />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey
              combination={`${ctrl} + Shift + L`}
              description={t('hotkey_go_to_line')}
            />
          </OLCol>
        </OLRow>

        <h3>{t('editing')}</h3>

        <OLRow>
          <OLCol xs={4}>
            <Hotkey
              combination={combo('hotkey_toggle_comment', `${ctrl} + /`)}
              description={t('hotkey_toggle_comment')}
            />
            <Hotkey
              combination={combo('hotkey_delete_current_line', `${ctrl} + D`)}
              description={t('hotkey_delete_current_line')}
            />
            <Hotkey
              combination={combo('hotkey_select_all', `${ctrl} + A`)}
              description={t('hotkey_select_all')}
            />
          </OLCol>

          <OLCol xs={4}>
            <Hotkey
              combination="Ctrl + U"
              description={t('hotkey_to_uppercase')}
            />
            <Hotkey
              combination="Ctrl + Shift + U"
              description={t('hotkey_to_lowercase')}
            />
            <Hotkey
              combination="Tab"
              description={t('hotkey_indent_selection')}
            />
          </OLCol>

          <OLCol xs={4}>
            <Hotkey
              combination={combo('hotkey_bold_text', `${ctrl} + B`)}
              description={t('hotkey_bold_text')}
            />
            <Hotkey
              combination={combo('hotkey_italic_text', `${ctrl} + I`)}
              description={t('hotkey_italic_text')}
            />
          </OLCol>
        </OLRow>

        <h3>{t('autocomplete')}</h3>

        <OLRow>
          <OLCol xs={4}>
            <Hotkey
              combination={combo('hotkey_autocomplete_menu', "Ctrl + Space")}
              description={t('hotkey_autocomplete_menu')}
            />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey
              combination="Up / Down"
              description={t('hotkey_select_candidate')}
            />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey
              combination="Enter / Tab"
              description={t('hotkey_insert_candidate')}
            />
          </OLCol>
        </OLRow>

        <h3>
          <Trans
            i18nKey="autocomplete_references"
            components={{ code: <code /> }}
          />
        </h3>

        <OLRow>
          <OLCol xs={4}>
            <Hotkey
              combination={`Ctrl + Space `}
              description={t('hotkey_search_references')}
            />
          </OLCol>
        </OLRow>

        {trackChangesVisible && (
          <>
            <h3>{t('review')}</h3>

            <OLRow>
              <OLCol xs={4}>
                <Hotkey
                  combination={`${ctrl} + J`}
                  description={t('hotkey_toggle_review_panel')}
                />
              </OLCol>
              <OLCol xs={4}>
                <Hotkey
                  combination={combo('hotkey_toggle_track_changes', `${ctrl} + Shift + A`)}
                  description={t('hotkey_toggle_track_changes')}
                />
              </OLCol>
              <OLCol xs={4}>
                <Hotkey
                  combination={`${ctrl} + Shift + C`}
                  description={t('hotkey_add_a_comment')}
                />
              </OLCol>
            </OLRow>
          </>
        )}
        <HotkeysModalBottomText />
      </OLModalBody>

      <OLModalFooter>
        <OLButton variant="secondary" onClick={handleHide}>
          {t('close')}
        </OLButton>
      </OLModalFooter>
    </OLModal>
  )
})

function Hotkey({
  combination,
  description,
}: {
  combination: string
  description: string
}) {
  return (
    <div className="hotkey" data-test-selector="hotkey">
      <span className="combination">{combination}</span>
      <span className="description">{description}</span>
    </div>
  )
}
