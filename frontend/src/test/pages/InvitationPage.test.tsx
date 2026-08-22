import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { vi, describe, it, expect } from 'vitest'
import { InvitationPage } from '@/pages/InvitationPage'

vi.mock('@/api/auth', () => ({
  authApi: {
    acceptInvite: vi.fn(),
  },
}))

function renderPage(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/invite${search}`]}>
      <Routes>
        <Route path="/invite" element={<InvitationPage />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('InvitationPage', () => {
  it('shows invalid invitation when no token', () => {
    renderPage()
    expect(screen.getByText('Invalid Invitation')).toBeInTheDocument()
  })

  it('shows invitation form when token is present', () => {
    renderPage('?token=abc123')
    expect(screen.getByRole('heading', { name: 'Accept Invitation' })).toBeInTheDocument()
    expect(screen.getByLabelText('Display Name')).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
    expect(screen.getByLabelText('Confirm Password')).toBeInTheDocument()
  })
})
