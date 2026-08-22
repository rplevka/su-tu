import { useEffect, useState, useCallback } from 'react'
import Map, { Marker as MapMarker, NavigationControl, Popup } from 'react-map-gl/maplibre'
import { markersApi, type Marker } from '@/api/markers'
import { NavBar } from '@/components/NavBar'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { MapPin } from 'lucide-react'
import 'maplibre-gl/dist/maplibre-gl.css'

const DEFAULT_VIEWPORT = {
  longitude: Number(import.meta.env.VITE_DEFAULT_LNG ?? -74.006),
  latitude: Number(import.meta.env.VITE_DEFAULT_LAT ?? 40.7128),
  zoom: Number(import.meta.env.VITE_DEFAULT_ZOOM ?? 10),
}

const MAP_STYLE = import.meta.env.VITE_MAP_STYLE || 'https://demotiles.maplibre.org/style.json'

export function MapPage() {
  const [markers, setMarkers] = useState<Marker[]>([])
  const [selectedMarker, setSelectedMarker] = useState<Marker | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadMarkers = useCallback(async () => {
    try {
      const response = await markersApi.list()
      setMarkers(response.data)
      setError(null)
    } catch {
      setError('Failed to load markers. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadMarkers()
  }, [loadMarkers])

  return (
    <div className="flex min-h-screen flex-col bg-muted/30">
      <NavBar />
      <div className="flex flex-1 overflow-hidden">
        <aside className="flex w-72 flex-col border-r bg-background">
          <div className="border-b p-4">
            <h2 className="font-semibold">Map Markers</h2>
            <p className="text-sm text-muted-foreground">{markers.length} location(s)</p>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {isLoading && <p className="p-4 text-sm text-muted-foreground">Loading markers...</p>}
            {error && <p className="p-4 text-sm text-destructive">{error}</p>}
            {!isLoading && markers.length === 0 && !error && (
              <p className="p-4 text-sm text-muted-foreground">No markers found.</p>
            )}
            {markers.map((marker) => (
              <button
                key={marker.id}
                onClick={() => setSelectedMarker(marker)}
                className="flex w-full items-start gap-3 rounded-md p-3 text-left transition-colors hover:bg-muted"
              >
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-medium">{marker.title}</p>
                  <p className="text-xs text-muted-foreground">{marker.description}</p>
                </div>
              </button>
            ))}
          </div>
          {selectedMarker && (
            <div className="border-t p-2">
              <Card>
                <CardHeader className="p-3">
                  <CardTitle className="text-sm">{selectedMarker.title}</CardTitle>
                  <CardDescription className="text-xs">
                    {selectedMarker.description}
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-3 pt-0">
                  <p className="text-xs text-muted-foreground">
                    {selectedMarker.lat.toFixed(4)}, {selectedMarker.lng.toFixed(4)}
                  </p>
                </CardContent>
              </Card>
            </div>
          )}
        </aside>

        <div className="relative flex-1" data-testid="map-container">
          <Map
            initialViewState={DEFAULT_VIEWPORT}
            style={{ width: '100%', height: '100%' }}
            mapStyle={MAP_STYLE}
          >
            <NavigationControl position="top-right" />
            {markers.map((marker) => (
              <MapMarker
                key={marker.id}
                longitude={marker.lng}
                latitude={marker.lat}
                onClick={() => setSelectedMarker(marker)}
                style={{ cursor: 'pointer' }}
              />
            ))}
            {selectedMarker && (
              <Popup
                longitude={selectedMarker.lng}
                latitude={selectedMarker.lat}
                onClose={() => setSelectedMarker(null)}
                closeOnClick={false}
              >
                <div className="p-1">
                  <p className="font-medium">{selectedMarker.title}</p>
                  <p className="text-sm text-muted-foreground">{selectedMarker.description}</p>
                </div>
              </Popup>
            )}
          </Map>
        </div>
      </div>
    </div>
  )
}
