import axios, {
  type AxiosError,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'
import { useAuthStore } from '@/store/authStore'

type RetryableRequestConfig = InternalAxiosRequestConfig & { _retry?: boolean }
const API_BASE_URL = '/api'

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: { 'Content-Type': 'application/json' },
})

apiClient.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token
  if (token) {
    config.headers.Authorization = 'Bearer ' + token
  }
  return config
})

let isRefreshing = false
let failedQueue: Array<{
  request: RetryableRequestConfig
  resolve: (value: AxiosResponse | PromiseLike<AxiosResponse>) => void
  reject: (error: unknown) => void
}> = []

function processQueue(error: unknown, token: string | null = null) {
  failedQueue.forEach((promise) => {
    if (error) {
      promise.reject(error)
    } else {
      if (token) {
        promise.request.headers.Authorization = 'Bearer ' + token
      }
      promise.resolve(apiClient(promise.request))
    }
  })
  failedQueue = []
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as RetryableRequestConfig | undefined

    if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
      if (isRefreshing) {
        return new Promise<AxiosResponse>((resolve, reject) => {
          failedQueue.push({ request: originalRequest, resolve, reject })
        })
      }

      originalRequest._retry = true
      isRefreshing = true

      const { refreshToken, logout, setToken } = useAuthStore.getState()
      if (!refreshToken) {
        logout()
        return Promise.reject(error)
      }

      try {
        const { data } = await axios.post<{ token: string }>(`${API_BASE_URL}/auth/refresh`, {
          refreshToken,
        })
        const newToken = data.token
        setToken(newToken)
        processQueue(null, newToken)
        originalRequest.headers.Authorization = 'Bearer ' + newToken
        return apiClient(originalRequest)
      } catch (refreshError) {
        processQueue(refreshError, null)
        logout()
        return Promise.reject(refreshError)
      } finally {
        isRefreshing = false
      }
    }

    return Promise.reject(error)
  }
)

export default apiClient
