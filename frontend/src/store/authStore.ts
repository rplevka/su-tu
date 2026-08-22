import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface User {
  id: string
  email: string
  displayName: string
}

interface AuthState {
  user: User | null
  token: string | null
  refreshToken: string | null
  isAuthenticated: boolean
  login: (user: User, token: string, refreshToken: string, remember?: boolean) => void
  logout: () => void
  setToken: (token: string) => void
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      token: null,
      refreshToken: null,
      isAuthenticated: false,
      login: (user, token, refreshToken, _remember = true) => {
        set({ user, token, refreshToken, isAuthenticated: true })
      },
      logout: () => {
        set({ user: null, token: null, refreshToken: null, isAuthenticated: false })
      },
      setToken: (token) => set({ token }),
    }),
    {
      name: 'su-tu-auth',
    }
  )
)
