import { useTranslation } from 'react-i18next'
import {
  UserSettingsProvider,
} from '@/shared/context/user-settings-context'
import CustomKeybindingsModal from './custom-keybindings-modal'


function KeyBindingsInner() {
  const { t } = useTranslation()


  return (
    <div className="kb-card">
      {/* owner review 2026-12-22 r3 (A1): the card heading and intro paragraph
          are removed — the rail switcher entry already names the page. */}
      {/* 2026-09-09 (owner R9 #4): custom key bindings manager — table of all
          available bindings with default + current values, per-action
          rebinding, JSON import/export, reset to Overleaf/Vim/Emacs defaults,
          Cancel/Apply. */}
      {/* owner review 2026-12-22 (L): the custom-bindings manager is part of
          the page now, not a modal behind a button */}
      <div className="mt-3 pt-3 kb-custom-section">
        <span className="form-text d-block mb-2">
          {t(
            'kb_customize_card_hint',
            'Rebind individual actions to your own keys (import / export as JSON).'
          )}
        </span>
        <CustomKeybindingsModal inline show={false} onClose={() => undefined} />
      </div>
    </div>
  )
}

/**
 * Per-user key bindings (owner request 2026-09-06, live-07 #5): wraps the
 * shared user-settings context (the /user/mysettings page already embeds the
 * `ol-userSettings` meta, and the project list page uses the same pattern),
 * and persists the choice through the standard `saveUserSettings('mode', …)`
 * endpoint. The source editor applies `userSettings.mode` via
 * `setKeybindings()` (use-codemirror-scope.ts) — the same store the project
 * settings "Key bindings" dropdown writes to, so both stay in sync.
 */
export default function KeyBindingsCard() {
  return (
    <UserSettingsProvider>
      <KeyBindingsInner />
    </UserSettingsProvider>
  )
}
