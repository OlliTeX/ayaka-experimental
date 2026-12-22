// Owner review 2026-01-XX: template conformance for /user/sessions.
// The session table itself is server-rendered (pug); this entry exists only to
// mount the ds-nav rail chrome (header / lower section) around it, exactly
// like the other user-settings pages, which previously fell back to the
// 'marketing' entry and therefore had no rail.
import { renderInReactLayout } from '@/react'
import '@/i18n'

renderInReactLayout('sessions-chrome-root', () => null)