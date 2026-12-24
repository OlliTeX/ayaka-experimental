import { ReactNode } from 'react'
import MaterialIcon from '@/shared/components/material-icon'
import { useActiveOverallTheme } from '@/shared/hooks/use-active-overall-theme'

export type PaywallContentProps = {
  illustration: { light: string; dark: string }
  headline: string
  features: string[]
  cta: ReactNode
}

export default function PaywallContent({
  illustration,
  headline,
  features,
  cta,
}: PaywallContentProps) {
  const theme = useActiveOverallTheme()

  return (
    <div className="paywall-content">
      <div className="paywall-content-illustration">
        <img
          src={theme === 'dark' ? illustration.dark : illustration.light}
          alt=""
        />
      </div>
      <div className="paywall-content-copy">
        <h3 className="paywall-content-headline">{headline}</h3>
        <ul className="paywall-content-features list-unstyled">
          {features.map(feature => (
            <li key={feature}>
              <MaterialIcon type="check" className="paywall-content-check" />
              <span>{feature}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="paywall-content-cta">{cta}</div>
    </div>
  )
}
