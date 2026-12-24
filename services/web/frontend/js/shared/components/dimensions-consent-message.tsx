import '../../../stylesheets/components/dimensions-consent-message.scss'

export function DimensionsConsentMessage() {
  return (
    <p className="dimensions-consent-message">
      This feature allows you to search for papers and other research content
      using{' '}
      <a
        href="https://www.dimensions.ai/"
        target="_blank"
        rel="noopener noreferrer"
        className="dimensions-link"
      >
        Dimensions
      </a>
      . By using Dimensions you are agreeing to these{' '}
      <a
        href="https://www.dimensions.ai/policies-terms-legal/"
        target="_blank"
        rel="noopener noreferrer"
        className="dimensions-link"
      >
        Terms
      </a>
      .
    </p>
  )
}
