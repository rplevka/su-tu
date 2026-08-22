import apiClient from './client'

export interface Marker {
  id: string
  lat: number
  lng: number
  title: string
  description: string
}

export const markersApi = {
  list: () => apiClient.get<Marker[]>('/markers'),
  get: (id: string) => apiClient.get<Marker>(`/markers/${id}`),
}
