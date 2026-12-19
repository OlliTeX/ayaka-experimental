import { useActiveOverallTheme } from '@/shared/hooks/use-active-overall-theme'
import getMeta from '@/utils/meta'
import overleafLogo from '@/shared/svgs/overleaf-a-ds-solution-mallard.svg'
import overleafLogoDark from '@/shared/svgs/overleaf-a-ds-solution-mallard-dark.svg'

export function DsNavOverleafLogo() {
  const appName = getMeta('ol-ExposedSettings')?.appName ?? 'Overleaf'
  const { customLogo, customLogoDark } = getMeta('ol-navbar')
  const activeOverallTheme = useActiveOverallTheme()

  // Instance custom logo wins when configured (settings.nav.custom_logo[_dark]),
  // matching the top-navbar brand; otherwise the stock Overleaf logo.
  const custom =
    activeOverallTheme === 'dark'
      ? customLogoDark || customLogo
      : customLogo || customLogoDark
  const logoSrc =
    custom ||
    (activeOverallTheme === 'dark' ? overleafLogoDark : overleafLogo)

  return (
    <div className="ds-nav-page-switcher-logo">
      <a href="/" aria-label={appName}>
        <img
          src={logoSrc}
          alt="Overleaf, A Digital Science Solution"
          height="59"
          width="130"
        />
      </a>
    </div>
  )
}