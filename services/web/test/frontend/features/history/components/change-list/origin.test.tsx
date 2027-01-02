import { render, screen } from '@testing-library/react'
import Origin from '@/features/history/components/change-list/origin'

describe('history origin labels', function () {
  it('labels MCP origins', function () {
    render(<Origin origin={{ kind: 'mcp' }} />)

    screen.getByText('(via MCP)')
  })

  it('preserves the fork Nextcloud origin label', function () {
    render(<Origin origin={{ kind: 'nextcloud' }} />)

    screen.getByText('(via Nextcloud)')
  })
})
