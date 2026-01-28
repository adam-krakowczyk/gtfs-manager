import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Search, ChevronRight, MapPin, Map, List } from 'lucide-react'
import { MapContainer, TileLayer, Polyline, Marker, Popup, useMap } from 'react-leaflet'
import L from 'leaflet'
import { gtfsApi, Route, Stop } from '../services/api'
import 'leaflet/dist/leaflet.css'

// Component to fit map bounds to polyline
function FitBounds({ coordinates }: { coordinates: [number, number][] }) {
  const map = useMap()

  useEffect(() => {
    if (coordinates.length > 0) {
      const bounds = L.latLngBounds(coordinates.map(c => [c[0], c[1]]))
      map.fitBounds(bounds, { padding: [20, 20] })
    }
  }, [map, coordinates])

  return null
}

// Custom icon for stops on route
const stopIcon = new L.Icon({
  iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-blue.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41]
})

export default function RoutesPage() {
  const [search, setSearch] = useState('')
  const [selectedRoute, setSelectedRoute] = useState<Route | null>(null)
  const [selectedDirection, setSelectedDirection] = useState(0)
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list')

  const { data: routes, isLoading } = useQuery({
    queryKey: ['routes', search],
    queryFn: () => gtfsApi.getRoutes(search || undefined).then(r => r.data),
    enabled: true
  })

  const { data: routeDetails } = useQuery({
    queryKey: ['route', selectedRoute?.route_id],
    queryFn: () => gtfsApi.getRoute(selectedRoute!.route_id).then(r => r.data),
    enabled: !!selectedRoute
  })

  const { data: routeStops } = useQuery({
    queryKey: ['routeStops', selectedRoute?.route_id, selectedDirection],
    queryFn: () => gtfsApi.getRouteStops(selectedRoute!.route_id, selectedDirection).then(r => r.data),
    enabled: !!selectedRoute
  })

  const { data: routeShape } = useQuery({
    queryKey: ['routeShape', selectedRoute?.route_id, selectedDirection],
    queryFn: () => gtfsApi.getRouteShape(selectedRoute!.route_id, selectedDirection).then(r => r.data),
    enabled: !!selectedRoute
  })

  const getRouteTypeIcon = (type: number) => {
    switch (type) {
      case 0: return 'Tramwaj'
      case 1: return 'Metro'
      case 2: return 'Kolej'
      case 3: return 'Autobus'
      case 11: return 'Trolejbus'
      default: return 'Transport'
    }
  }

  // Stałe kolory dla typów pojazdów
  const getRouteColor = (routeType: number, routeName?: string) => {
    // Linie metropolitalne (M...) - pomarańczowy
    if (routeName && routeName.toUpperCase().startsWith('M')) {
      return '#F97316'  // Pomarańczowy
    }
    switch (routeType) {
      case 0: return '#22C55E'   // Tramwaj - zielony
      case 3: return '#0EA5E9'   // Autobus - błękitny
      case 11: return '#374151'  // Trolejbus - ciemno szary
      default: return '#3B82F6'  // Domyślnie niebieski
    }
  }

  return (
    <div className="flex gap-6">
      {/* Lista linii */}
      <div className="w-80 flex-shrink-0">
        <div className="bg-white rounded-xl shadow-sm p-4">
          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Szukaj linii..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="space-y-1 max-h-[600px] overflow-y-auto">
            {isLoading ? (
              <p className="text-gray-500 text-center py-4">Ładowanie...</p>
            ) : routes?.length === 0 ? (
              <p className="text-gray-500 text-center py-4">Brak wyników</p>
            ) : (
              routes?.map(route => (
                <button
                  key={route.route_id}
                  onClick={() => {
                    setSelectedRoute(route)
                    setSelectedDirection(0)
                  }}
                  className={`w-full text-left p-3 rounded-lg transition-colors flex items-center gap-3 ${
                    selectedRoute?.route_id === route.route_id
                      ? 'bg-blue-50 border border-blue-200'
                      : 'hover:bg-gray-50'
                  }`}
                >
                  <span
                    className="w-12 h-8 flex items-center justify-center rounded text-white text-sm font-bold"
                    style={{ backgroundColor: getRouteColor(route.route_type, route.route_short_name) }}
                  >
                    {route.route_short_name}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{route.route_long_name}</p>
                    <p className="text-xs text-gray-500">{getRouteTypeIcon(route.route_type)}</p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-gray-400" />
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Szczegóły linii */}
      <div className="flex-1">
        {selectedRoute ? (
          <div className="bg-white rounded-xl shadow-sm p-6">
            <div className="flex items-center gap-4 mb-6">
              <span
                className="w-16 h-12 flex items-center justify-center rounded-lg text-white text-xl font-bold"
                style={{ backgroundColor: getRouteColor(selectedRoute.route_type, selectedRoute.route_short_name) }}
              >
                {selectedRoute.route_short_name}
              </span>
              <div>
                <h2 className="text-xl font-bold">{selectedRoute.route_long_name}</h2>
                <p className="text-gray-500">{getRouteTypeIcon(selectedRoute.route_type)}</p>
              </div>
            </div>

            {/* Kierunki */}
            {routeDetails?.directions && routeDetails.directions.length > 0 && (
              <div className="mb-6">
                <h3 className="font-semibold mb-2">Kierunek:</h3>
                <div className="flex gap-2">
                  {routeDetails.directions.map((dir, idx) => (
                    <button
                      key={idx}
                      onClick={() => setSelectedDirection(dir.direction_id)}
                      className={`px-4 py-2 rounded-lg text-sm ${
                        selectedDirection === dir.direction_id
                          ? 'bg-blue-600 text-white'
                          : 'bg-gray-100 hover:bg-gray-200'
                      }`}
                    >
                      {dir.headsign}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Przystanki */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-semibold">Przystanki na trasie:</h3>
                <div className="flex gap-1 bg-gray-100 rounded-lg p-1">
                  <button
                    onClick={() => setViewMode('list')}
                    className={`flex items-center gap-1 px-3 py-1.5 rounded-md text-sm transition-colors ${
                      viewMode === 'list'
                        ? 'bg-white shadow text-blue-600'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    <List className="w-4 h-4" />
                    Lista
                  </button>
                  <button
                    onClick={() => setViewMode('map')}
                    className={`flex items-center gap-1 px-3 py-1.5 rounded-md text-sm transition-colors ${
                      viewMode === 'map'
                        ? 'bg-white shadow text-blue-600'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    <Map className="w-4 h-4" />
                    Mapa
                  </button>
                </div>
              </div>

              {viewMode === 'list' ? (
                <div className="space-y-1">
                  {routeStops?.map((stop, idx) => (
                    <div
                      key={stop.stop_id}
                      className="flex items-center gap-3 p-2 rounded hover:bg-gray-50"
                    >
                      <div className="w-6 h-6 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center text-xs font-medium">
                        {idx + 1}
                      </div>
                      <MapPin className="w-4 h-4 text-gray-400" />
                      <span className="text-sm">{stop.stop_name}</span>
                    </div>
                  ))}

                  {routeStops?.length === 0 && (
                    <p className="text-gray-500">Brak danych o przystankach</p>
                  )}
                </div>
              ) : (
                <div className="h-[500px] rounded-lg overflow-hidden border border-gray-200">
                  {routeShape && routeShape.coordinates.length > 0 ? (
                    <MapContainer
                      key={`${selectedRoute.route_id}-${selectedDirection}`}
                      center={[routeShape.coordinates[0][0], routeShape.coordinates[0][1]]}
                      zoom={13}
                      className="h-full w-full"
                    >
                      <TileLayer
                        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                      />

                      {/* Fit bounds to route shape */}
                      <FitBounds coordinates={routeShape.coordinates} />

                      {/* Polyline for route shape */}
                      <Polyline
                        positions={routeShape.coordinates}
                        pathOptions={{
                          color: getRouteColor(selectedRoute.route_type, selectedRoute.route_short_name),
                          weight: 5,
                          opacity: 0.8
                        }}
                      />

                      {/* Stop markers */}
                      {routeShape.stops.map((stop, idx) => (
                        <Marker
                          key={stop.stop_id}
                          position={[stop.stop_lat, stop.stop_lon]}
                          icon={stopIcon}
                        >
                          <Popup>
                            <div className="text-center">
                              <div className="font-semibold">{idx + 1}. {stop.stop_name}</div>
                              <div className="text-xs text-gray-500">ID: {stop.stop_id}</div>
                            </div>
                          </Popup>
                        </Marker>
                      ))}
                    </MapContainer>
                  ) : routeStops && routeStops.length > 0 ? (
                    // Fallback: if no shape, show stops on map
                    <MapContainer
                      key={`fallback-${selectedRoute.route_id}-${selectedDirection}`}
                      center={[routeStops[0].stop_lat, routeStops[0].stop_lon]}
                      zoom={13}
                      className="h-full w-full"
                    >
                      <TileLayer
                        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                      />

                      {/* Stop markers from routeStops */}
                      {routeStops.map((stop, idx) => (
                        <Marker
                          key={stop.stop_id}
                          position={[stop.stop_lat, stop.stop_lon]}
                          icon={stopIcon}
                        >
                          <Popup>
                            <div className="text-center">
                              <div className="font-semibold">{idx + 1}. {stop.stop_name}</div>
                              <div className="text-xs text-gray-500">ID: {stop.stop_id}</div>
                            </div>
                          </Popup>
                        </Marker>
                      ))}
                    </MapContainer>
                  ) : (
                    <div className="h-full flex items-center justify-center text-gray-500">
                      Brak danych o trasie
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="bg-white rounded-xl shadow-sm p-6 text-center text-gray-500">
            <p>Wybierz linię z listy, aby zobaczyć szczegóły</p>
          </div>
        )}
      </div>
    </div>
  )
}
