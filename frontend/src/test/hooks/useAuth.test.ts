import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, beforeEach } from 'vitest'
import { useAuth } from '@/hooks/useAuth'
import { useAuthStore } from '@/store/authStore'

describe('useAuth', () => {
  beforeEach(() => {
    act(() => {
      useAuthStore.getState().logout()
    })
  })

  it('returns auth state', () => {
    const { result } = renderHook(() => useAuth())
    expect(result.current.isAuthenticated).toBe(false)
    expect(result.current.user).toBeNull()
  })

  it('reflects login state changes', () => {
    const { result } = renderHook(() => useAuth())
    act(() => {
      result.current.login({ id: '1', email: 'a@b.com', displayName: 'A' }, 'tok', 'ref')
    })
    expect(result.current.isAuthenticated).toBe(true)
  })
})
