import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Search, MapPin, Clock, Bus, ChevronRight, Building2, Map, List, AlertTriangle } from 'lucide-react'
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet'
import MarkerClusterGroup from 'react-leaflet-cluster'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import 'leaflet.markercluster/dist/MarkerCluster.css'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import { gtfsApi, Stop } from '../services/api'

// Fix for default marker icons in Leaflet with webpack/vite
delete (L.Icon.Default.prototype as any)._getIconUrl
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
})

// Custom marker for selected stop
const selectedIcon = new L.Icon({
  iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-red.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41]
})

const defaultIcon = new L.Icon({
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41]
})

const inactiveIcon = new L.Icon({
  iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-orange.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41]
})

// Component to recenter map on selected stop
function MapController({ selectedStop }: { selectedStop: Stop | null }) {
  const map = useMap()

  useEffect(() => {
    if (selectedStop && selectedStop.stop_lat && selectedStop.stop_lon) {
      map.setView([selectedStop.stop_lat, selectedStop.stop_lon], 16)
    }
  }, [selectedStop, map])

  return null
}

type ViewMode = 'list' | 'map'
type StopsFilter = 'all' | 'inactive'

export default function StopsPage() {
  const [viewMode, setViewMode] = useState<ViewMode>('list')
  const [stopsFilter, setStopsFilter] = useState<StopsFilter>('all')
  const [selectedCity, setSelectedCity] = useState<string | null>(null)
  const [selectedStop, setSelectedStop] = useState<Stop | null>(null)
  const [searchInCity, setSearchInCity] = useState('')
  const [globalSearch, setGlobalSearch] = useState('')
  const [selectedDate, setSelectedDate] = useState(() => {
    const now = new Date()
    return now.toISOString().slice(0, 10).replace(/-/g, '')
  })
  const [selectedTime, setSelectedTime] = useState(() => {
    const now = new Date()
    return `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`
  })

  // Pobierz listę miast
  const { data: cities, isLoading: loadingCities } = useQuery({
    queryKey: ['cities'],
    queryFn: () => gtfsApi.getCities().then(r => r.data)
  })

  // Pobierz przystanki w wybranym mieście
  const { data: cityStops, isLoading: loadingStops } = useQuery({
    queryKey: ['cityStops', selectedCity, searchInCity],
    queryFn: () => gtfsApi.getCityStops(selectedCity!, searchInCity || undefined).then(r => r.data),
    enabled: !!selectedCity && !globalSearch
  })

  // Globalne wyszukiwanie przystanków
  const { data: searchResults, isLoading: loadingSearch } = useQuery({
    queryKey: ['stopsSearch', globalSearch],
    queryFn: () => gtfsApi.getStops(globalSearch).then(r => r.data),
    enabled: globalSearch.length >= 2
  })

  // Wszystkie przystanki do mapy
  const { data: allStops, isLoading: loadingAllStops } = useQuery({
    queryKey: ['allStops'],
    queryFn: () => gtfsApi.getAllStops().then(r => r.data),
    enabled: viewMode === 'map' && stopsFilter === 'all'
  })

  // Nieaktywne przystanki (bez powiązania z rozkładem)
  const { data: inactiveStopsData, isLoading: loadingInactive } = useQuery({
    queryKey: ['inactiveStops'],
    queryFn: () => gtfsApi.getInactiveStops().then(r => r.data),
    enabled: stopsFilter === 'inactive'
  })

  // Pobierz odjazdy dla wybranego przystanku
  const { data: departures } = useQuery({
    queryKey: ['departures', selectedStop?.stop_id, selectedDate, selectedTime],
    queryFn: () => gtfsApi.getStopDepartures(selectedStop!.stop_id, selectedDate, selectedTime).then(r => r.data),
    enabled: !!selectedStop,
    refetchInterval: 30000
  })

  // Determine which stops to show on the map
  const stopsForMap = stopsFilter === 'inactive' ? inactiveStopsData?.stops : allStops

  const formatDateForInput = (dateStr: string) => {
    return `${dateStr.slice(0, 4)}-${dateStr.slice(4, 6)}-${dateStr.slice(6, 8)}`
  }

  const handleDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSelectedDate(e.target.value.replace(/-/g, ''))
  }

  const getDayName = (dateStr: string) => {
    const date = new Date(
      parseInt(dateStr.slice(0, 4)),
      parseInt(dateStr.slice(4, 6)) - 1,
      parseInt(dateStr.slice(6, 8))
    )
    const days = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota']
    return days[date.getDay()]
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

  // Grupuj odjazdy po linii i kierunku
  const groupedDepartures = departures?.reduce((acc, dep) => {
    const key = `${dep.route_short_name}-${dep.trip_headsign}`
    if (!acc[key]) {
      acc[key] = {
        route_short_name: dep.route_short_name,
        route_long_name: dep.route_long_name,
        trip_headsign: dep.trip_headsign,
        route_type: dep.route_type,
        times: []
      }
    }
    acc[key].times.push(dep.departure_time)
    return acc
  }, {} as Record<string, { route_short_name: string; route_long_name: string; trip_headsign: string; route_type: number; times: string[] }>)

  // Default center for GZM region (Katowice)
  const defaultCenter: [number, number] = [50.2649, 19.0238]

  // Custom cluster icon
  const createClusterCustomIcon = (cluster: any) => {
    const count = cluster.getChildCount()
    let size = 'small'
    let dimension = 30

    if (count >= 100) {
      size = 'large'
      dimension = 50
    } else if (count >= 10) {
      size = 'medium'
      dimension = 40
    }

    return L.divIcon({
      html: `<div class="cluster-icon cluster-${size}">${count}</div>`,
      className: 'custom-cluster-icon',
      iconSize: L.point(dimension, dimension, true)
    })
  }

  return (
    <div className="space-y-6">
      {/* Nagłówek */}
      <div className="bg-gradient-to-r from-blue-600 to-blue-700 rounded-xl p-6 text-white">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h1 className="text-2xl font-bold mb-2">Przystanki</h1>
            <p className="text-blue-100">Wybierz miasto lub wyszukaj przystanek po nazwie, ID lub kodzie</p>
          </div>

          <div className="flex gap-2">
            {/* Filtr nieaktywnych */}
            <button
              onClick={() => {
                setStopsFilter(stopsFilter === 'inactive' ? 'all' : 'inactive')
                setSelectedCity(null)
                setSelectedStop(null)
                setGlobalSearch('')
              }}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg transition-colors ${
                stopsFilter === 'inactive'
                  ? 'bg-orange-500 text-white'
                  : 'bg-white/10 text-white hover:bg-white/20'
              }`}
              title="Pokaż przystanki bez rozkładu jazdy"
            >
              <AlertTriangle className="w-4 h-4" />
              Nieaktywne
              {inactiveStopsData && (
                <span className="ml-1 px-1.5 py-0.5 bg-white/20 rounded text-xs">
                  {inactiveStopsData.count}
                </span>
              )}
            </button>

            {/* Przełącznik widoku */}
            <div className="flex bg-white/10 rounded-lg p-1">
              <button
                onClick={() => setViewMode('list')}
                className={`flex items-center gap-2 px-3 py-2 rounded-md transition-colors ${
                  viewMode === 'list' ? 'bg-white text-blue-600' : 'text-white hover:bg-white/10'
                }`}
              >
                <List className="w-4 h-4" />
                Lista
              </button>
              <button
                onClick={() => setViewMode('map')}
                className={`flex items-center gap-2 px-3 py-2 rounded-md transition-colors ${
                  viewMode === 'map' ? 'bg-white text-blue-600' : 'text-white hover:bg-white/10'
                }`}
              >
                <Map className="w-4 h-4" />
                Mapa
              </button>
            </div>
          </div>
        </div>

        {/* Globalne wyszukiwanie - tylko gdy nie pokazujemy nieaktywnych */}
        {stopsFilter === 'all' && (
          <div className="relative max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-blue-300" />
            <input
              type="text"
              placeholder="Szukaj przystanku (nazwa, ID, kod)..."
              value={globalSearch}
              onChange={(e) => {
                setGlobalSearch(e.target.value)
                if (e.target.value) {
                  setSelectedCity(null)
                  setSelectedStop(null)
                }
              }}
              className="w-full pl-10 pr-4 py-3 bg-white/10 backdrop-blur border border-white/20 rounded-lg text-white placeholder-blue-200 focus:outline-none focus:ring-2 focus:ring-white/50"
            />
            {globalSearch && (
              <button
                onClick={() => setGlobalSearch('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-blue-200 hover:text-white text-xl"
              >
                ×
              </button>
            )}
          </div>
        )}

        {/* Info o nieaktywnych przystankach */}
        {stopsFilter === 'inactive' && (
          <div className="bg-orange-500/30 rounded-lg px-4 py-2 text-sm">
            <AlertTriangle className="w-4 h-4 inline mr-2" />
            Przystanki bez powiązania z rozkładem jazdy - nie występują w żadnych trasach
          </div>
        )}
      </div>

      {/* Style dla klastrów */}
      <style>{`
        .custom-cluster-icon {
          background: transparent;
        }
        .cluster-icon {
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 50%;
          font-weight: bold;
          color: white;
          box-shadow: 0 2px 5px rgba(0,0,0,0.3);
        }
        .cluster-small {
          background: #3B82F6;
          width: 30px;
          height: 30px;
          font-size: 12px;
        }
        .cluster-medium {
          background: #F59E0B;
          width: 40px;
          height: 40px;
          font-size: 14px;
        }
        .cluster-large {
          background: #EF4444;
          width: 50px;
          height: 50px;
          font-size: 16px;
        }
      `}</style>

      {viewMode === 'map' ? (
        // ========== WIDOK MAPY ==========
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Mapa */}
          <div className="lg:col-span-2 bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="bg-gray-50 px-4 py-3 border-b">
              <h2 className="font-semibold flex items-center gap-2">
                {stopsFilter === 'inactive' ? (
                  <AlertTriangle className="w-5 h-5 text-orange-500" />
                ) : (
                  <Map className="w-5 h-5 text-blue-600" />
                )}
                {stopsFilter === 'inactive' ? 'Nieaktywne przystanki' : 'Mapa przystanków'}
                {(loadingAllStops || loadingInactive) ? (
                  <span className="text-gray-500 font-normal">(ładowanie...)</span>
                ) : stopsForMap && (
                  <span className="text-gray-500 font-normal">({stopsForMap.length} przystanków)</span>
                )}
              </h2>
              <p className="text-xs text-gray-500 mt-1">
                {stopsFilter === 'inactive'
                  ? 'Przystanki które nie mają żadnych odjazdów'
                  : 'Przybliż mapę, aby zobaczyć poszczególne przystanki'}
              </p>
            </div>

            <div style={{ height: '500px' }}>
              <MapContainer
                center={defaultCenter}
                zoom={11}
                style={{ height: '100%', width: '100%' }}
              >
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                <MapController selectedStop={selectedStop} />

                <MarkerClusterGroup
                  chunkedLoading
                  iconCreateFunction={createClusterCustomIcon}
                  maxClusterRadius={60}
                  spiderfyOnMaxZoom={true}
                  showCoverageOnHover={false}
                  zoomToBoundsOnClick={true}
                >
                  {stopsForMap?.filter(stop => stop.stop_lat && stop.stop_lon).map(stop => (
                    <Marker
                      key={stop.stop_id}
                      position={[stop.stop_lat, stop.stop_lon]}
                      icon={
                        selectedStop?.stop_id === stop.stop_id
                          ? selectedIcon
                          : stopsFilter === 'inactive'
                            ? inactiveIcon
                            : defaultIcon
                      }
                      eventHandlers={{
                        click: () => setSelectedStop(stop)
                      }}
                    >
                      <Popup>
                        <div className="min-w-[200px]">
                          <div className="font-bold text-sm mb-1">{stop.stop_name}</div>
                          <div className="text-xs text-gray-500 mb-2">
                            {stop.stop_code && <div>Kod: <span className="font-mono">{stop.stop_code}</span></div>}
                            <div>ID: <span className="font-mono">{stop.stop_id}</span></div>
                            {stop.city && <div>{stop.city}</div>}
                          </div>
                          <button
                            onClick={() => setSelectedStop(stop)}
                            className="w-full px-3 py-1.5 bg-blue-600 text-white text-xs rounded hover:bg-blue-700 transition-colors"
                          >
                            Pokaż odjazdy
                          </button>
                        </div>
                      </Popup>
                    </Marker>
                  ))}
                </MarkerClusterGroup>
              </MapContainer>
            </div>
          </div>

          {/* Odjazdy z przystanku */}
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="bg-gray-50 px-4 py-3 border-b">
              <h2 className="font-semibold flex items-center gap-2">
                <Clock className="w-5 h-5 text-green-600" />
                {selectedStop ? selectedStop.stop_name : 'Odjazdy'}
              </h2>
              {selectedStop && (
                <>
                  <div className="text-xs text-gray-500 mt-1 mb-2">
                    {selectedStop.stop_code && <span className="mr-3">Kod: <span className="font-mono">{selectedStop.stop_code}</span></span>}
                    <span>ID: <span className="font-mono">{selectedStop.stop_id}</span></span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="date"
                      value={formatDateForInput(selectedDate)}
                      onChange={handleDateChange}
                      className="flex-1 px-2 py-1 text-sm border border-gray-200 rounded"
                    />
                    <input
                      type="time"
                      value={selectedTime}
                      onChange={(e) => setSelectedTime(e.target.value)}
                      className="px-2 py-1 text-sm border border-gray-200 rounded"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="max-h-[450px] overflow-y-auto">
              {!selectedStop ? (
                <div className="p-8 text-center text-gray-400">
                  <MapPin className="w-12 h-12 mx-auto mb-2 opacity-50" />
                  <p>Kliknij przystanek na mapie</p>
                </div>
              ) : !groupedDepartures || Object.keys(groupedDepartures).length === 0 ? (
                <div className="p-4 text-center text-gray-500">
                  Brak odjazdów w wybranym dniu
                </div>
              ) : (
                <div className="p-4 space-y-4">
                  <div className="text-sm text-gray-500 text-center">
                    {getDayName(selectedDate)} {formatDateForInput(selectedDate)}
                  </div>

                  {Object.values(groupedDepartures).map((group, idx) => (
                    <div key={idx} className="border rounded-lg overflow-hidden">
                      <div className="flex items-center gap-3 p-3 bg-gray-50 border-b">
                        <span
                          className="w-12 h-8 flex items-center justify-center rounded text-white text-sm font-bold"
                          style={{ backgroundColor: getRouteColor(group.route_type, group.route_short_name) }}
                        >
                          {group.route_short_name}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium">Kierunek: {group.trip_headsign}</div>
                        </div>
                      </div>
                      <div className="p-3 bg-white">
                        <div className="flex flex-wrap gap-2">
                          {group.times.map((time, i) => (
                            <span
                              key={i}
                              className="inline-flex items-center px-2 py-1 bg-gray-100 rounded text-sm font-mono"
                            >
                              <span className="font-bold text-blue-700">{time.slice(0, 2)}</span>
                              <span className="text-gray-400 mx-0.5">:</span>
                              <span>{time.slice(3, 5)}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : stopsFilter === 'inactive' ? (
        // ========== WIDOK LISTY NIEAKTYWNYCH PRZYSTANKÓW ==========
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Lista nieaktywnych przystanków */}
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="bg-orange-50 px-4 py-3 border-b border-orange-200">
              <h2 className="font-semibold flex items-center gap-2 text-orange-700">
                <AlertTriangle className="w-5 h-5" />
                Nieaktywne przystanki ({inactiveStopsData?.count || 0})
              </h2>
              <p className="text-xs text-orange-600 mt-1">
                Przystanki które nie mają powiązania z żadnym kursem
              </p>
            </div>

            <div className="max-h-[500px] overflow-y-auto">
              {loadingInactive ? (
                <div className="p-4 text-center text-gray-500">Ładowanie...</div>
              ) : !inactiveStopsData || inactiveStopsData.stops.length === 0 ? (
                <div className="p-8 text-center text-gray-500">
                  <MapPin className="w-12 h-12 mx-auto mb-2 opacity-50" />
                  <p>Wszystkie przystanki są aktywne</p>
                </div>
              ) : (
                <div className="divide-y">
                  {inactiveStopsData.stops.map(stop => (
                    <button
                      key={stop.stop_id}
                      onClick={() => setSelectedStop(stop)}
                      className={`w-full text-left px-4 py-3 hover:bg-orange-50 transition-colors ${
                        selectedStop?.stop_id === stop.stop_id ? 'bg-orange-100 border-l-4 border-orange-500' : ''
                      }`}
                    >
                      <div className="font-medium text-sm">{stop.stop_name}</div>
                      <div className="text-xs text-gray-500 flex flex-wrap gap-x-3">
                        {stop.stop_code && <span>Kod: <span className="font-mono">{stop.stop_code}</span></span>}
                        <span>ID: <span className="font-mono">{stop.stop_id}</span></span>
                        {stop.city && <span className="text-orange-600">{stop.city}</span>}
                        {stop.street && <span>{stop.street}</span>}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Szczegóły wybranego przystanku */}
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="bg-gray-50 px-4 py-3 border-b">
              <h2 className="font-semibold flex items-center gap-2">
                <MapPin className="w-5 h-5 text-orange-500" />
                {selectedStop ? selectedStop.stop_name : 'Szczegóły przystanku'}
              </h2>
            </div>

            <div className="p-4">
              {!selectedStop ? (
                <div className="py-8 text-center text-gray-400">
                  <MapPin className="w-12 h-12 mx-auto mb-2 opacity-50" />
                  <p>Wybierz przystanek z listy</p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="bg-orange-50 border border-orange-200 rounded-lg p-4">
                    <div className="flex items-center gap-2 text-orange-700 mb-2">
                      <AlertTriangle className="w-5 h-5" />
                      <span className="font-medium">Przystanek nieaktywny</span>
                    </div>
                    <p className="text-sm text-orange-600">
                      Ten przystanek nie ma żadnych odjazdów w aktualnym rozkładzie jazdy.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="flex justify-between py-2 border-b">
                      <span className="text-gray-500">Nazwa:</span>
                      <span className="font-medium">{selectedStop.stop_name}</span>
                    </div>
                    <div className="flex justify-between py-2 border-b">
                      <span className="text-gray-500">ID:</span>
                      <span className="font-mono">{selectedStop.stop_id}</span>
                    </div>
                    {selectedStop.stop_code && (
                      <div className="flex justify-between py-2 border-b">
                        <span className="text-gray-500">Kod:</span>
                        <span className="font-mono">{selectedStop.stop_code}</span>
                      </div>
                    )}
                    {selectedStop.city && (
                      <div className="flex justify-between py-2 border-b">
                        <span className="text-gray-500">Miasto:</span>
                        <span>{selectedStop.city}</span>
                      </div>
                    )}
                    {selectedStop.street && (
                      <div className="flex justify-between py-2 border-b">
                        <span className="text-gray-500">Ulica:</span>
                        <span>{selectedStop.street}</span>
                      </div>
                    )}
                    <div className="flex justify-between py-2 border-b">
                      <span className="text-gray-500">Współrzędne:</span>
                      <span className="font-mono text-sm">
                        {selectedStop.stop_lat?.toFixed(6)}, {selectedStop.stop_lon?.toFixed(6)}
                      </span>
                    </div>
                  </div>

                  <button
                    onClick={() => setViewMode('map')}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                  >
                    <Map className="w-4 h-4" />
                    Pokaż na mapie
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        // ========== WIDOK LISTY ==========
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Lista miast */}
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="bg-gray-50 px-4 py-3 border-b">
              <h2 className="font-semibold flex items-center gap-2">
                <Building2 className="w-5 h-5 text-blue-600" />
                Miasta ({cities?.length || 0})
              </h2>
            </div>

            <div className="max-h-[500px] overflow-y-auto">
              {loadingCities ? (
                <div className="p-4 text-center text-gray-500">Ładowanie...</div>
              ) : (
                <div className="divide-y">
                  {cities?.map(city => (
                    <button
                      key={city.city}
                      onClick={() => {
                        setSelectedCity(city.city)
                        setSelectedStop(null)
                        setSearchInCity('')
                        setGlobalSearch('')
                      }}
                      className={`w-full text-left px-4 py-3 flex items-center justify-between hover:bg-gray-50 transition-colors ${
                        selectedCity === city.city ? 'bg-blue-50 border-l-4 border-blue-600' : ''
                      }`}
                    >
                      <span className="font-medium">{city.city}</span>
                      <span className="text-sm text-gray-500 flex items-center gap-1">
                        {city.stop_count}
                        <ChevronRight className="w-4 h-4" />
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Lista przystanków w mieście lub wyniki wyszukiwania */}
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="bg-gray-50 px-4 py-3 border-b">
              <div className="flex items-center justify-between mb-2">
                <h2 className="font-semibold flex items-center gap-2">
                  <MapPin className="w-5 h-5 text-red-500" />
                  {globalSearch
                    ? `Wyniki wyszukiwania: "${globalSearch}"`
                    : selectedCity
                      ? `Przystanki w: ${selectedCity}`
                      : 'Wybierz miasto'}
                </h2>
                {/* Przycisk do mapy dla wybranych przystanków */}
                {(cityStops || searchResults) && (
                  <button
                    onClick={() => setViewMode('map')}
                    className="flex items-center gap-1 px-2 py-1 text-xs bg-blue-100 text-blue-700 rounded hover:bg-blue-200 transition-colors"
                  >
                    <Map className="w-3 h-3" />
                    Mapa
                  </button>
                )}
              </div>
              {selectedCity && !globalSearch && (
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    type="text"
                    placeholder="Szukaj przystanku..."
                    value={searchInCity}
                    onChange={(e) => setSearchInCity(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}
            </div>

            <div className="max-h-[450px] overflow-y-auto">
              {globalSearch ? (
                globalSearch.length < 2 ? (
                  <div className="p-4 text-center text-gray-500">Wpisz co najmniej 2 znaki</div>
                ) : loadingSearch ? (
                  <div className="p-4 text-center text-gray-500">Szukam...</div>
                ) : !searchResults || searchResults.length === 0 ? (
                  <div className="p-4 text-center text-gray-500">Nie znaleziono przystanków</div>
                ) : (
                  <div className="divide-y">
                    {searchResults.map(stop => (
                      <button
                        key={stop.stop_id}
                        onClick={() => setSelectedStop(stop)}
                        className={`w-full text-left px-4 py-3 hover:bg-gray-50 transition-colors ${
                          selectedStop?.stop_id === stop.stop_id ? 'bg-blue-50 border-l-4 border-blue-600' : ''
                        }`}
                      >
                        <div className="font-medium text-sm">{stop.stop_name}</div>
                        <div className="text-xs text-gray-500 flex flex-wrap gap-x-3">
                          {stop.stop_code && <span>Kod: <span className="font-mono">{stop.stop_code}</span></span>}
                          <span>ID: <span className="font-mono">{stop.stop_id}</span></span>
                          {stop.city && <span className="text-blue-600">{stop.city}</span>}
                          {stop.street && <span>{stop.street}</span>}
                        </div>
                      </button>
                    ))}
                  </div>
                )
              ) : !selectedCity ? (
                <div className="p-8 text-center text-gray-400">
                  <Building2 className="w-12 h-12 mx-auto mb-2 opacity-50" />
                  <p>Wybierz miasto z listy</p>
                </div>
              ) : loadingStops ? (
                <div className="p-4 text-center text-gray-500">Ładowanie...</div>
              ) : cityStops?.length === 0 ? (
                <div className="p-4 text-center text-gray-500">Brak przystanków</div>
              ) : (
                <div className="divide-y">
                  {cityStops?.map(stop => (
                    <button
                      key={stop.stop_id}
                      onClick={() => setSelectedStop(stop)}
                      className={`w-full text-left px-4 py-3 hover:bg-gray-50 transition-colors ${
                        selectedStop?.stop_id === stop.stop_id ? 'bg-blue-50 border-l-4 border-blue-600' : ''
                      }`}
                    >
                      <div className="font-medium text-sm">{stop.stop_name}</div>
                      <div className="text-xs text-gray-500 flex flex-wrap gap-x-3">
                        {stop.stop_code && <span>Kod: <span className="font-mono">{stop.stop_code}</span></span>}
                        <span>ID: <span className="font-mono">{stop.stop_id}</span></span>
                        {stop.street && <span>{stop.street}</span>}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Odjazdy z przystanku */}
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="bg-gray-50 px-4 py-3 border-b">
              <h2 className="font-semibold flex items-center gap-2">
                <Clock className="w-5 h-5 text-green-600" />
                {selectedStop ? selectedStop.stop_name : 'Odjazdy'}
              </h2>
              {selectedStop && (
                <>
                  <div className="text-xs text-gray-500 mt-1 mb-2">
                    {selectedStop.stop_code && <span className="mr-3">Kod: <span className="font-mono">{selectedStop.stop_code}</span></span>}
                    <span>ID: <span className="font-mono">{selectedStop.stop_id}</span></span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="date"
                      value={formatDateForInput(selectedDate)}
                      onChange={handleDateChange}
                      className="flex-1 px-2 py-1 text-sm border border-gray-200 rounded"
                    />
                    <input
                      type="time"
                      value={selectedTime}
                      onChange={(e) => setSelectedTime(e.target.value)}
                      className="px-2 py-1 text-sm border border-gray-200 rounded"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="max-h-[450px] overflow-y-auto">
              {!selectedStop ? (
                <div className="p-8 text-center text-gray-400">
                  <Bus className="w-12 h-12 mx-auto mb-2 opacity-50" />
                  <p>Wybierz przystanek</p>
                </div>
              ) : !groupedDepartures || Object.keys(groupedDepartures).length === 0 ? (
                <div className="p-4 text-center text-gray-500">
                  Brak odjazdów w wybranym dniu
                </div>
              ) : (
                <div className="p-4 space-y-4">
                  <div className="text-sm text-gray-500 text-center">
                    {getDayName(selectedDate)} {formatDateForInput(selectedDate)}
                  </div>

                  {Object.values(groupedDepartures).map((group, idx) => (
                    <div key={idx} className="border rounded-lg overflow-hidden">
                      <div className="flex items-center gap-3 p-3 bg-gray-50 border-b">
                        <span
                          className="w-12 h-8 flex items-center justify-center rounded text-white text-sm font-bold"
                          style={{ backgroundColor: getRouteColor(group.route_type, group.route_short_name) }}
                        >
                          {group.route_short_name}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium">Kierunek: {group.trip_headsign}</div>
                        </div>
                      </div>
                      <div className="p-3 bg-white">
                        <div className="flex flex-wrap gap-2">
                          {group.times.map((time, i) => (
                            <span
                              key={i}
                              className="inline-flex items-center px-2 py-1 bg-gray-100 rounded text-sm font-mono"
                            >
                              <span className="font-bold text-blue-700">{time.slice(0, 2)}</span>
                              <span className="text-gray-400 mx-0.5">:</span>
                              <span>{time.slice(3, 5)}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
