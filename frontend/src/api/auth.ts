import apiClient from './client'

export interface RegisterPayload {
  email: string
  password: string
}

export interface LoginPayload {
  email: string
  password: string
}

export interface AcceptInvitePayload {
  token: string
  displayName: string
  password: string
}

export interface AuthResponse {
  user: { id: string; email: string; displayName: string }
  token: string
  refreshToken: string
}

export const authApi = {
  register: (payload: RegisterPayload) =>
    apiClient.post<{ message: string }>('/auth/register', payload),
  login: (payload: LoginPayload) => apiClient.post<AuthResponse>('/auth/login', payload),
  acceptInvite: (payload: AcceptInvitePayload) =>
    apiClient.post<AuthResponse>('/auth/accept-invite', payload),
  refresh: (refreshToken: string) =>
    apiClient.post<{ token: string }>('/auth/refresh', { refreshToken }),
  me: () => apiClient.get<{ user: { id: string; email: string; displayName: string } }>('/auth/me'),
}
