import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Clock, Calendar, MapPin, ArrowRight, ArrowLeft, Train, Bus, Zap, CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { gtfsApi, Route } from '../services/api'

type ViewMode = 'lines' | 'timetable'

export default function TimetablePage() {
  const [viewMode, setViewMode] = useState<ViewMode>('lines')
  const [selectedRoute, setSelectedRoute] = useState<Route | null>(null)
  const [selectedDirection, setSelectedDirection] = useState(0)
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null)
  const [selectedDate, setSelectedDate] = useState(() => {
    const now = new Date()
    return now.toISOString().slice(0, 10).replace(/-/g, '')
  })

  // Pobierz wszystkie linie
  const { data: allRoutes, isLoading: loadingRoutes } = useQuery({
    queryKey: ['allRoutes'],
    queryFn: () => gtfsApi.getRoutes().then(r => r.data)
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

  const { data: timetable } = useQuery({
    queryKey: ['timetable', selectedRoute?.route_id, selectedDirection, selectedStopId, selectedDate],
    queryFn: () => gtfsApi.getRouteTimetable(
      selectedRoute!.route_id,
      selectedDirection,
      selectedStopId || undefined,
      selectedDate
    ).then(r => r.data),
    enabled: !!selectedRoute && !!selectedStopId
  })

  // Pobierz daty zmian rozkładu
  const { data: calendarDates } = useQuery({
    queryKey: ['calendarDates'],
    queryFn: () => gtfsApi.getCalendarDates().then(r => r.data)
  })

  // Grupowanie linii według typu
  const groupedRoutes = useMemo(() => {
    if (!allRoutes) return null

    const trams: Route[] = []
    const trolleys: Route[] = []
    const busNormal: Route[] = []
    const busNight: Route[] = []
    const busMetro: Route[] = []
    const busFree: Route[] = []
    const busReplacement: Route[] = []

    allRoutes.forEach(route => {
      const name = route.route_short_name.toUpperCase()

      if (route.route_type === 0) {
        // Tramwaj
        trams.push(route)
      } else if (route.route_type === 11 || /^[A-H]$/.test(name)) {
        // Trolejbus
        trolleys.push(route)
      } else if (route.route_type === 3 || route.route_type === 700) {
        // Autobus - kategoryzacja
        if (name.includes('N') && /\d+N/.test(name)) {
          busNight.push(route)
        } else if (name.startsWith('M')) {
          busMetro.push(route)
        } else if (name.startsWith('Z-') || name === 'Z1' || name === 'Z7' || name === 'Z38') {
          busFree.push(route)
        } else if (name.startsWith('T-') || name.startsWith('Z') && /^Z\d/.test(name)) {
          busReplacement.push(route)
        } else {
          busNormal.push(route)
        }
      } else {
        busNormal.push(route)
      }
    })

    // Sortowanie
    const sortRoutes = (routes: Route[]) => {
      return routes.sort((a, b) => {
        const aNum = parseInt(a.route_short_name.replace(/\D/g, '')) || 0
        const bNum = parseInt(b.route_short_name.replace(/\D/g, '')) || 0
        if (aNum !== bNum) return aNum - bNum
        return a.route_short_name.localeCompare(b.route_short_name)
      })
    }

    return {
      trams: sortRoutes(trams),
      trolleys: sortRoutes(trolleys),
      busNormal: sortRoutes(busNormal),
      busNight: sortRoutes(busNight),
      busMetro: sortRoutes(busMetro),
      busFree: sortRoutes(busFree),
      busReplacement: sortRoutes(busReplacement)
    }
  }, [allRoutes])

  const formatDateForInput = (dateStr: string) => {
    return `${dateStr.slice(0, 4)}-${dateStr.slice(4, 6)}-${dateStr.slice(6, 8)}`
  }

  const handleDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSelectedDate(e.target.value.replace(/-/g, ''))
  }

  const handleRouteSelect = (route: Route) => {
    setSelectedRoute(route)
    setSelectedDirection(0)
    setSelectedStopId(null)
    setViewMode('timetable')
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

  // Filtruj daty zmian - tylko przyszłe i w zakresie ważności
  const relevantChangeDates = useMemo(() => {
    if (!calendarDates?.change_dates) return []

    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const feedEnd = calendarDates.feed_end_date || '99999999'

    return calendarDates.change_dates.filter(date => {
      return date >= today && date <= feedEnd
    }).slice(0, 10) // Ogranicz do 10 najbliższych
  }, [calendarDates])

  // Nawigacja do poprzedniej/następnej daty zmiany
  const goToNextChangeDate = () => {
    if (!relevantChangeDates.length) return
    const nextDate = relevantChangeDates.find(d => d > selectedDate)
    if (nextDate) setSelectedDate(nextDate)
  }

  const goToPrevChangeDate = () => {
    if (!calendarDates?.change_dates) return
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const prevDates = calendarDates.change_dates.filter(d => d < selectedDate && d >= today)
    if (prevDates.length) setSelectedDate(prevDates[prevDates.length - 1])
  }

  const sortedHours = timetable?.times
    ? Object.keys(timetable.times).sort((a, b) => parseInt(a) - parseInt(b))
    : []

  // Komponent przycisku linii
  const RouteButton = ({ route }: { route: Route }) => (
    <button
      onClick={() => handleRouteSelect(route)}
      className="px-3 py-2 rounded text-white text-sm font-bold hover:opacity-80 transition-opacity min-w-[50px]"
      style={{ backgroundColor: getRouteColor(route.route_type, route.route_short_name) }}
    >
      {route.route_short_name}
    </button>
  )

  // Komponent sekcji z liniami
  const RouteSection = ({
    title,
    icon,
    routes,
    color
  }: {
    title: string
    icon: React.ReactNode
    routes: Route[]
    color: string
  }) => {
    if (routes.length === 0) return null

    return (
      <div className="mb-6">
        <div className={`flex items-center gap-2 mb-3 pb-2 border-b-2`} style={{ borderColor: color }}>
          <span style={{ color }}>{icon}</span>
          <h3 className="font-bold text-lg" style={{ color }}>{title}</h3>
          <span className="text-gray-400 text-sm">({routes.length})</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {routes.map(route => (
            <RouteButton key={route.route_id} route={route} />
          ))}
        </div>
      </div>
    )
  }

  // Widok listy linii
  if (viewMode === 'lines') {
    return (
      <div className="space-y-6">
        {/* Nagłówek */}
        <div className="bg-gradient-to-r from-green-600 to-green-700 rounded-xl p-6 text-white">
          <div className="flex items-start justify-between">
            <div>
              <h1 className="text-2xl font-bold mb-2">Rozkład jazdy</h1>
              <p className="text-green-100">Wybierz linię, aby zobaczyć rozkład</p>
            </div>
            {calendarDates && (calendarDates.feed_start_date || calendarDates.feed_end_date) && (
              <div className="text-right text-sm">
                <div className="flex items-center gap-2 text-green-100">
                  <CalendarDays className="w-4 h-4" />
                  <span>Ważność rozkładu:</span>
                </div>
                <div className="font-semibold mt-1">
                  {calendarDates.feed_start_date && formatDateForInput(calendarDates.feed_start_date)}
                  {' - '}
                  {calendarDates.feed_end_date && formatDateForInput(calendarDates.feed_end_date)}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Legenda kolorów */}
        <div className="bg-white rounded-xl shadow-sm p-4">
          <h3 className="text-sm font-semibold text-gray-700 mb-3">Legenda kolorów (według danych ZTM)</h3>
          <div className="flex flex-wrap gap-4 text-sm">
            <div className="flex items-center gap-2">
              <span className="w-8 h-6 rounded text-white text-xs font-bold flex items-center justify-center" style={{ backgroundColor: '#000000' }}></span>
              <span className="text-gray-600">Podstawowy</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-8 h-6 rounded text-white text-xs font-bold flex items-center justify-center" style={{ backgroundColor: '#FF0000' }}></span>
              <span className="text-gray-600">Wyróżniony czerwony</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-8 h-6 rounded text-white text-xs font-bold flex items-center justify-center" style={{ backgroundColor: '#0000FF' }}></span>
              <span className="text-gray-600">Wyróżniony niebieski</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-8 h-6 rounded text-white text-xs font-bold flex items-center justify-center" style={{ backgroundColor: '#008000' }}></span>
              <span className="text-gray-600">Wyróżniony zielony</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-8 h-6 rounded text-white text-xs font-bold flex items-center justify-center" style={{ backgroundColor: '#FF8000' }}></span>
              <span className="text-gray-600">Wyróżniony pomarańczowy</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-8 h-6 rounded text-black text-xs font-bold flex items-center justify-center" style={{ backgroundColor: '#00FFFF' }}></span>
              <span className="text-gray-600">Wyróżniony turkusowy</span>
            </div>
          </div>
          <p className="text-xs text-gray-400 mt-3">Kolory są przypisane indywidualnie do każdej linii przez ZTM GZM</p>
        </div>

        {loadingRoutes ? (
          <div className="bg-white rounded-xl shadow-sm p-8 text-center text-gray-500">
            Ładowanie linii...
          </div>
        ) : groupedRoutes ? (
          <div className="bg-white rounded-xl shadow-sm p-6">
            {/* Tramwaje */}
            <RouteSection
              title="Tramwaj"
              icon={<Train className="w-6 h-6" />}
              routes={groupedRoutes.trams}
              color="#DC2626"
            />

            {/* Trolejbusy */}
            <RouteSection
              title="Trolejbus"
              icon={<Zap className="w-6 h-6" />}
              routes={groupedRoutes.trolleys}
              color="#374151"
            />

            {/* Linie Metropolitalne */}
            <RouteSection
              title="Linia Metropolitalna"
              icon={<Bus className="w-6 h-6" />}
              routes={groupedRoutes.busMetro}
              color="#F97316"
            />

            {/* Autobusy */}
            <div className="mb-6">
              <div className="flex items-center gap-2 mb-4 pb-2 border-b-2 border-sky-500">
                <Bus className="w-6 h-6 text-sky-500" />
                <h3 className="font-bold text-lg text-sky-500">Autobus</h3>
              </div>

              {/* Normalne */}
              {groupedRoutes.busNormal.length > 0 && (
                <div className="mb-4">
                  <h4 className="text-sm font-semibold text-gray-600 mb-2 uppercase tracking-wide">Normalna</h4>
                  <div className="flex flex-wrap gap-2">
                    {groupedRoutes.busNormal.map(route => (
                      <RouteButton key={route.route_id} route={route} />
                    ))}
                  </div>
                </div>
              )}

              {/* Nocne */}
              {groupedRoutes.busNight.length > 0 && (
                <div className="mb-4">
                  <h4 className="text-sm font-semibold text-gray-600 mb-2 uppercase tracking-wide">Nocna</h4>
                  <div className="flex flex-wrap gap-2">
                    {groupedRoutes.busNight.map(route => (
                      <RouteButton key={route.route_id} route={route} />
                    ))}
                  </div>
                </div>
              )}

              {/* Bezpłatne */}
              {groupedRoutes.busFree.length > 0 && (
                <div className="mb-4">
                  <h4 className="text-sm font-semibold text-gray-600 mb-2 uppercase tracking-wide">Bezpłatna</h4>
                  <div className="flex flex-wrap gap-2">
                    {groupedRoutes.busFree.map(route => (
                      <RouteButton key={route.route_id} route={route} />
                    ))}
                  </div>
                </div>
              )}

              {/* Zastępcze */}
              {groupedRoutes.busReplacement.length > 0 && (
                <div className="mb-4">
                  <h4 className="text-sm font-semibold text-gray-600 mb-2 uppercase tracking-wide">Autobusowa komunikacja zastępcza</h4>
                  <div className="flex flex-wrap gap-2">
                    {groupedRoutes.busReplacement.map(route => (
                      <RouteButton key={route.route_id} route={route} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
    )
  }

  // Widok rozkładu dla wybranej linii
  return (
    <div className="space-y-6">
      {/* Nagłówek z przyciskiem powrotu */}
      <div className="bg-gradient-to-r from-green-600 to-green-700 rounded-xl p-6 text-white">
        <button
          onClick={() => setViewMode('lines')}
          className="flex items-center gap-2 text-green-100 hover:text-white mb-3 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Powrót do listy linii
        </button>
        <div className="flex items-center gap-4">
          <span
            className="w-16 h-12 flex items-center justify-center rounded text-xl font-bold"
            style={{ backgroundColor: selectedRoute ? getRouteColor(selectedRoute.route_type, selectedRoute.route_short_name) : '#3B82F6' }}
          >
            {selectedRoute?.route_short_name}
          </span>
          <div>
            <h1 className="text-xl font-bold">{selectedRoute?.route_long_name}</h1>
          </div>
        </div>
      </div>

      {/* Panel wyboru */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        {/* Ważność rozkładu */}
        {calendarDates && (calendarDates.feed_start_date || calendarDates.feed_end_date) && (
          <div className="mb-4 pb-4 border-b border-gray-100">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <CalendarDays className="w-4 h-4 text-green-600" />
                <span>Ważność rozkładu:</span>
                <span className="font-semibold text-gray-800">
                  {calendarDates.feed_start_date && formatDateForInput(calendarDates.feed_start_date)}
                  {' - '}
                  {calendarDates.feed_end_date && formatDateForInput(calendarDates.feed_end_date)}
                </span>
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Kierunek */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Kierunek</label>
            <select
              value={selectedDirection}
              onChange={(e) => {
                setSelectedDirection(Number(e.target.value))
                setSelectedStopId(null)
              }}
              className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500"
            >
              {routeDetails?.directions?.map(dir => (
                <option key={dir.direction_id} value={dir.direction_id}>
                  {dir.headsign}
                </option>
              ))}
            </select>
          </div>

          {/* Przystanek */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Przystanek</label>
            <select
              value={selectedStopId || ''}
              onChange={(e) => setSelectedStopId(e.target.value)}
              disabled={!routeStops || routeStops.length === 0}
              className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500 disabled:bg-gray-100"
            >
              <option value="">Wybierz przystanek</option>
              {routeStops?.map((stop, idx) => (
                <option key={stop.stop_id} value={stop.stop_id}>
                  {idx + 1}. {stop.stop_name}
                </option>
              ))}
            </select>
          </div>

          {/* Data z nawigacją */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Data</label>
            <div className="flex gap-2">
              <button
                onClick={goToPrevChangeDate}
                className="p-2 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                title="Poprzednia zmiana rozkładu"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="relative flex-1">
                <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  type="date"
                  value={formatDateForInput(selectedDate)}
                  onChange={handleDateChange}
                  min={calendarDates?.feed_start_date ? formatDateForInput(calendarDates.feed_start_date) : undefined}
                  max={calendarDates?.feed_end_date ? formatDateForInput(calendarDates.feed_end_date) : undefined}
                  className="w-full pl-10 pr-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500"
                />
              </div>
              <button
                onClick={goToNextChangeDate}
                className="p-2 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                title="Następna zmiana rozkładu"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Szybkie przejścia do dat zmian rozkładu */}
        {relevantChangeDates.length > 0 && (
          <div className="mt-4 pt-4 border-t border-gray-100">
            <div className="flex items-center gap-2 mb-2">
              <CalendarDays className="w-4 h-4 text-orange-500" />
              <span className="text-sm font-medium text-gray-700">Daty zmian rozkładu:</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {relevantChangeDates.map(date => (
                <button
                  key={date}
                  onClick={() => setSelectedDate(date)}
                  className={`px-3 py-1 text-sm rounded-full transition-colors ${
                    selectedDate === date
                      ? 'bg-green-600 text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {formatDateForInput(date)}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Przystanki na trasie */}
      {routeStops && routeStops.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm p-4">
          <h3 className="font-semibold mb-3 flex items-center gap-2">
            <MapPin className="w-4 h-4 text-gray-500" />
            Przystanki na trasie
          </h3>
          <div className="flex flex-wrap items-center gap-1 text-sm">
            {routeStops.map((stop, idx) => (
              <span key={stop.stop_id} className="flex items-center">
                <button
                  onClick={() => setSelectedStopId(stop.stop_id)}
                  className={`px-2 py-1 rounded transition-colors ${
                    selectedStopId === stop.stop_id
                      ? 'bg-green-600 text-white font-medium'
                      : 'hover:bg-gray-100 text-gray-600'
                  }`}
                >
                  {stop.stop_name}
                </button>
                {idx < routeStops.length - 1 && (
                  <ArrowRight className="w-3 h-3 text-gray-300 mx-1" />
                )}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Rozkład */}
      {selectedStopId && (
        <div className="bg-white rounded-xl shadow-sm overflow-hidden">
          {/* Nagłówek rozkładu */}
          <div className="bg-gray-800 text-white p-4">
            <div className="flex items-center gap-4">
              <span
                className="w-14 h-10 flex items-center justify-center rounded text-lg font-bold"
                style={{ backgroundColor: selectedRoute ? getRouteColor(selectedRoute.route_type, selectedRoute.route_short_name) : '#3B82F6' }}
              >
                {selectedRoute?.route_short_name}
              </span>
              <div>
                <div className="font-bold">
                  Kierunek: {routeDetails?.directions?.find(d => d.direction_id === selectedDirection)?.headsign}
                </div>
                <div className="text-gray-300 text-sm">
                  {routeStops?.find(s => s.stop_id === selectedStopId)?.stop_name}
                </div>
              </div>
            </div>
          </div>

          {/* Info o dniu */}
          <div className="bg-gray-100 px-4 py-2 border-b text-sm text-gray-600">
            Rozkład na dzień: <strong>{getDayName(selectedDate)}</strong>, {formatDateForInput(selectedDate)}
          </div>

          {/* Tabliczka z godzinami */}
          {sortedHours.length > 0 ? (
            <div className="p-6">
              <div className="flex flex-wrap items-baseline gap-x-1 gap-y-2 leading-relaxed">
                {sortedHours.map((hour) => (
                  <span key={hour} className="inline-flex items-baseline">
                    <span className="text-2xl font-bold text-blue-700 mr-1">
                      {hour}
                    </span>
                    {(timetable.times[hour] as string[]).map((min, i) => (
                      <span key={i} className="text-base text-gray-700 mr-2">
                        {min}
                      </span>
                    ))}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="p-8 text-center text-gray-500">
              <Clock className="w-12 h-12 mx-auto mb-4 text-gray-300" />
              <p>Brak kursów w wybranym dniu</p>
            </div>
          )}
        </div>
      )}

      {/* Placeholder gdy nie wybrano przystanku */}
      {!selectedStopId && (
        <div className="bg-white rounded-xl shadow-sm p-8 text-center">
          <Clock className="w-12 h-12 mx-auto mb-4 text-gray-300" />
          <p className="text-gray-500">Wybierz przystanek, aby zobaczyć rozkład</p>
        </div>
      )}
    </div>
  )
}
