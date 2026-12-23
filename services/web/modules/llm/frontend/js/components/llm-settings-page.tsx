import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import getMeta from '@/utils/meta'
import LLMSettingsSection from './llm-settings-section'
import MaterialIcon from '@/shared/components/material-icon' // overleaf r14 (G3): symbol beside card titles
import LLMEditorSettings from './llm-editor-settings' // overleaf-lab: per-user editor prefs
import LLMComplianceSettings from './llm-compliance-settings' // overleaf-lab: user-scoped review rubrics
import LLMUsageMeter from './llm-usage-meter' // overleaf-lab (usage meter)
import { useRailSwitcherEntries } from '@/shared/components/sidebar/rail-switcher-entries'
import { UserProvider } from '@/shared/context/user-context'
import useWaitForI18n from '@/shared/hooks/use-wait-for-i18n'
import useScrollToIdOnLoad from '@/shared/hooks/use-scroll-to-id-on-load'
// overleaf-lab: BYO table/editor styles were only imported by the admin page,
// so this page shipped with zero module CSS — import the shared stylesheet here too.
import '../../stylesheets/llm-settings.scss'
// overleaf-lab: shared upstream-AI design tokens (--wf-*) used by the settings chrome
import '../../stylesheets/llm-ui.scss'

// overleaf-lab (2026-11, owner request): the user-facing page used the same
// section chrome as /admin/llm/settings (badge + title + description + border
// body) instead of bare h2 headings, so both look like one product surface.
function SettingsBlock({
    num,
    icon,
    title,
    desc,
    children,
}: {
    num: string
    icon?: string
    title: string
    desc: string
    children?: React.ReactNode
}) {
    return (
        <div className="llm-settings-section">
            <div className="llm-settings-section-header">
                                {icon && <MaterialIcon type={icon} className="ol-llm-settings-section-icon" />}
                                {title}
            </div>
            <p className="llm-settings-section-desc">{desc}</p>
            <div className="llm-settings-section-body">
                <div style={{ padding: 16 }}>{children}</div>
            </div>
        </div>
    )
}

export default function LLMSettingsPage() {
    const { t } = useTranslation()
    const { isReady } = useWaitForI18n()
    useScrollToIdOnLoad()
    const user = getMeta('ol-user') || {}

    // owner review 2026-12-22 r9 (D): the sections become context-sensitive
    // navbar switcher entries — one pane at a time, full-column content like
    // the /admin/llm/settings template (no card box, no offset grid)
    const sections = [
        {
            id: 'editor',
            icon: 'edit_note',
            title: t('editor', 'Editor'),
            desc: t(
                'user_settings_editor_desc',
                'How AI behaves in your editor: inline completion and your per-task model choices.'
            ),
            node: <LLMEditorSettings />,
        },
        {
            id: 'connections',
            icon: 'link',
            title: t('ai_connections', 'Connections & models'),
            desc: t(
                'user_settings_connections_desc',
                'Your own provider connections (bring your own key) and the model each task uses. Leave empty to use the institution connection.'
            ),
            node: <LLMSettingsSection initialSettings={user.llmSettings} />,
        },
        {
            id: 'compliance',
            icon: 'shield',
            title: t('compliance_review', 'Compliance Review'),
            desc: t(
                'user_settings_review_desc',
                'The guidelines the AI check runs against your documents. These rubrics are yours, per account.'
            ),
            node: <LLMComplianceSettings />,
        },
        {
            id: 'usage',
            icon: 'insights',
            title: t('llm_usage', 'Usage'),
            desc: t(
                'user_settings_usage_desc',
                'Your token usage across chat, the AI assistant, completion and reviews — site and personal connections.'
            ),
            node: <LLMUsageMeter scope="user" />,
        },
    ]
    const [active, setActive] = useState(sections[0].id)
    useRailSwitcherEntries(
        sections.map(sec => ({ id: sec.id, label: sec.title, icon: sec.icon })),
        active,
        setActive
    )
    const current = sections.find(sec => sec.id === active) ?? sections[0]

    return (
        <div className="llm-settings-page">
            <div className="page-header">
                <h1 className="ds-page-header-title"><span className="material-symbols" aria-hidden="true">smart_toy</span>{t('llm_settings', 'LLM Settings')}</h1>
        <p className="ds-page-header-desc">{t('llm_settings_page_desc')}</p>
            </div>
            {isReady ? (
                <UserProvider>
                    <SettingsBlock num={current.id} icon={current.icon} title={current.title} desc={current.desc}>
                        {current.node}
                    </SettingsBlock>
                </UserProvider>
            ) : null}
        </div>
    )
}
