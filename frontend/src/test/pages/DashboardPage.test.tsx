import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, beforeEach } from 'vitest'
import { DashboardPage } from '@/pages/DashboardPage'
import { useAuthStore } from '@/store/authStore'

const loggedInUser = { id: '1', email: 'test@example.com', displayName: 'Test User' }

describe('DashboardPage', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: loggedInUser,
      token: 'token',
      refreshToken: 'refresh',
      isAuthenticated: true,
    })
  })

  it('renders dashboard content for authenticated user', () => {
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>
    )
    expect(screen.getByText(/Welcome back/)).toBeInTheDocument()
    expect(screen.getAllByText('Test User').length).toBeGreaterThan(0)
  })

  it('renders stats cards', () => {
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>
    )
    expect(screen.getByText('Active Sessions')).toBeInTheDocument()
    expect(screen.getByText('Team Members')).toBeInTheDocument()
    expect(screen.getByText('Map Markers')).toBeInTheDocument()
  })
})
