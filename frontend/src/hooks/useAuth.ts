import { useAuthStore } from '@/store/authStore'

export function useAuth() {
  const { user, token, login, logout, isAuthenticated } = useAuthStore()
  return { user, token, login, logout, isAuthenticated }
}
