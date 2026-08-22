import { render, screen } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { describe, it, expect } from 'vitest'
import { ProtectedRoute } from '@/router/ProtectedRoute'
import { useAuthStore } from '@/store/authStore'

function renderProtectedRoute(isAuthenticated: boolean) {
  useAuthStore.setState({
    user: isAuthenticated ? { id: '1', email: 'test@example.com', displayName: 'Test' } : null,
    token: isAuthenticated ? 'token' : null,
    refreshToken: isAuthenticated ? 'refresh' : null,
    isAuthenticated,
  })

  return render(
    <MemoryRouter initialEntries={['/protected']}>
      <Routes>
        <Route path="/login" element={<div>Login Page</div>} />
        <Route
          path="/protected"
          element={
            <ProtectedRoute>
              <div>Protected Content</div>
            </ProtectedRoute>
          }
        />
      </Routes>
    </MemoryRouter>
  )
}

describe('ProtectedRoute', () => {
  it('renders children when authenticated', () => {
    renderProtectedRoute(true)
    expect(screen.getByText('Protected Content')).toBeInTheDocument()
  })

  it('redirects to login when not authenticated', () => {
    renderProtectedRoute(false)
    expect(screen.getByText('Login Page')).toBeInTheDocument()
    expect(screen.queryByText('Protected Content')).not.toBeInTheDocument()
  })
})
