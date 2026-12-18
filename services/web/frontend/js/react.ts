import { createElement } from 'react'
import './marketing'
import './features/header-footer-react'
import { createRoot } from 'react-dom/client'
import { ReactNode } from 'react'
import { MaybeDsNavSidebar } from '@/shared/components/sidebar/ds-nav-page-shell'

export function renderInReactLayout(
  parentId: string,
  createChildren: () => ReactNode
) {
  const parentElement = document.getElementById(parentId)
  if (parentElement) {
    const root = createRoot(parentElement)
    // MaybeDsNavSidebar is a no-op unless the page opted into the ds-nav
    // sidebar (dsNavSidebar pug local -> dsNavSidebarPage meta flag).
    root.render(createElement(MaybeDsNavSidebar, null, createChildren()))
  }
}
