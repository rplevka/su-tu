import { describe, it, expect, beforeEach } from 'vitest'
import { act } from '@testing-library/react'
import { useAuthStore } from '@/store/authStore'

describe('authStore', () => {
  beforeEach(() => {
    act(() => {
      useAuthStore.getState().logout()
    })
  })

  it('starts unauthenticated', () => {
    const state = useAuthStore.getState()
    expect(state.isAuthenticated).toBe(false)
    expect(state.user).toBeNull()
    expect(state.token).toBeNull()
  })

  it('sets authenticated state on login', () => {
    act(() => {
      useAuthStore
        .getState()
        .login(
          { id: '1', email: 'test@example.com', displayName: 'Test' },
          'token123',
          'refresh123'
        )
    })
    const state = useAuthStore.getState()
    expect(state.isAuthenticated).toBe(true)
    expect(state.token).toBe('token123')
    expect(state.user?.email).toBe('test@example.com')
  })

  it('clears state on logout', () => {
    act(() => {
      useAuthStore
        .getState()
        .login(
          { id: '1', email: 'test@example.com', displayName: 'Test' },
          'token123',
          'refresh123'
        )
    })
    act(() => {
      useAuthStore.getState().logout()
    })
    const state = useAuthStore.getState()
    expect(state.isAuthenticated).toBe(false)
    expect(state.token).toBeNull()
    expect(state.user).toBeNull()
  })

  it('updates token with setToken', () => {
    act(() => {
      useAuthStore.getState().setToken('newtoken')
    })
    expect(useAuthStore.getState().token).toBe('newtoken')
  })
})
