import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { MapPage } from '@/pages/MapPage'
import { useAuthStore } from '@/store/authStore'
import * as markersApiModule from '@/api/markers'

vi.mock('@/api/markers', () => ({
  markersApi: {
    list: vi.fn(),
    get: vi.fn(),
  },
}))

const mockedMarkersApi = vi.mocked(markersApiModule.markersApi)

describe('MapPage', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: { id: '1', email: 'test@example.com', displayName: 'Test' },
      token: 'token',
      refreshToken: 'refresh',
      isAuthenticated: true,
    })
    mockedMarkersApi.list.mockResolvedValue({ data: [] } as never)
  })

  it('renders map container', async () => {
    render(
      <MemoryRouter>
        <MapPage />
      </MemoryRouter>
    )
    await waitFor(() => {
      expect(screen.getByTestId('map-container')).toBeInTheDocument()
    })
  })

  it('renders markers in sidebar when loaded', async () => {
    mockedMarkersApi.list.mockResolvedValueOnce({
      data: [
        { id: '1', lat: 40.7128, lng: -74.006, title: 'NYC', description: 'New York City' },
      ],
    } as never)

    render(
      <MemoryRouter>
        <MapPage />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText('NYC')).toBeInTheDocument()
    })
  })

  it('shows error when markers fail to load', async () => {
    mockedMarkersApi.list.mockRejectedValueOnce(new Error('Network error'))

    render(
      <MemoryRouter>
        <MapPage />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText('Failed to load markers. Please try again.')).toBeInTheDocument()
    })
  })
})
