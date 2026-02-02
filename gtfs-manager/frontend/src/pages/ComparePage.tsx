import { useState, useMemo, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import {
  GitCompare, Database, Loader2, AlertCircle, Check, X, Minus,
  ChevronDown, ChevronUp, MapPin, Bus, Clock, FileText, Download, Star, Trash2, Search, RefreshCw, Wrench
} from 'lucide-react'
import api, { TaskStatus, gtfsApi } from '../services/api'

interface Dataset {
  id: number
  name: string
  source_file: string
  source_type: string
  loaded_at: string
  feed_start_date: string
  feed_end_date: string
  routes_count: number
  stops_count: number
  trips_count: number
  stop_times_count: number
  is_primary: boolean
}

interface RouteDiff {
  route_short_name: string
  route_id?: string
  route_id_a?: string
  route_id_b?: string
  route_long_name?: string
  route_type?: number
  route_color?: string
  differences?: Array<{ field: string; value_a: any; value_b: any }>
}

interface StopDiff {
  stop_id: string
  stop_name?: string
  stop_name_a?: string
  stop_name_b?: string
  stop_lat?: number
  stop_lon?: number
  city?: string
  differences?: Array<{ field: string; value_a: any; value_b: any }>
}

type TabType = 'summary' | 'routes' | 'stops' | 'timetable'

export default function ComparePage() {
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()

  // Pobierz wartości z URL (persystencja przy odświeżeniu)
  const datasetA = searchParams.get('a') ? parseInt(searchParams.get('a')!) : null
  const datasetB = searchParams.get('b') ? parseInt(searchParams.get('b')!) : null

  // Funkcje do ustawiania datasetów (aktualizują URL)
  const setDatasetA = (id: number | null) => {
    setSearchParams(prev => {
      if (id === null) {
        prev.delete('a')
      } else {
        prev.set('a', id.toString())
      }
      return prev
    }, { replace: true })
  }

  const setDatasetB = (id: number | null) => {
    setSearchParams(prev => {
      if (id === null) {
        prev.delete('b')
      } else {
        prev.set('b', id.toString())
      }
      return prev
    }, { replace: true })
  }

  const [activeTab, setActiveTab] = useState<TabType>('summary')
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    onlyA: true,
    onlyB: true,
    different: true
  })

  // Stan dla porównania rozkładów jazdy
  const [selectedRoute, setSelectedRoute] = useState<string>('')
  const [selectedStop, setSelectedStop] = useState<string>('')
  const [selectedDirection, setSelectedDirection] = useState<number>(0)
  const [routeSearch, setRouteSearch] = useState<string>('')
  const [selectedDayType, setSelectedDayType] = useState<string>('weekday')

  // Stan dla usuwania datasetu
  const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null)
  const [deleteStatus, setDeleteStatus] = useState<TaskStatus | null>(null)

  // Pobierz listę datasetów - używamy tego samego formatu co App.tsx
  const { data: datasets = [], isLoading: loadingDatasets, refetch: refetchDatasets } = useQuery({
    queryKey: ['datasets'],
    queryFn: () => api.get('/datasets').then(r => r.data.datasets as Dataset[]),
    staleTime: 30000 // 30 sekund - nie odświeżaj zbyt często
  })

  // Porównanie linii
  const { data: routesComparison, isLoading: loadingRoutes, refetch: refetchRoutes } = useQuery({
    queryKey: ['compareRoutes', datasetA, datasetB],
    queryFn: () => api.post('/datasets/compare/routes', { dataset_a: datasetA, dataset_b: datasetB }).then(r => r.data),
    enabled: !!datasetA && !!datasetB && datasetA !== datasetB
  })

  // Porównanie przystanków
  const { data: stopsComparison, isLoading: loadingStops, refetch: refetchStops } = useQuery({
    queryKey: ['compareStops', datasetA, datasetB],
    queryFn: () => api.post('/datasets/compare/stops', { dataset_a: datasetA, dataset_b: datasetB }).then(r => r.data),
    enabled: !!datasetA && !!datasetB && datasetA !== datasetB
  })

  // Lista linii z datasetu A (do wyboru)
  const { data: routesListA } = useQuery({
    queryKey: ['routesList', datasetA],
    queryFn: () => api.get(`/datasets/${datasetA}/routes`).then(r => r.data),
    enabled: !!datasetA
  })

  // Przystanki dla wybranej linii z datasetu A
  const { data: routeStopsA } = useQuery({
    queryKey: ['routeStops', datasetA, selectedRoute, selectedDirection],
    queryFn: () => api.get(`/datasets/${datasetA}/routes/${encodeURIComponent(selectedRoute)}/stops`, {
      params: { direction_id: selectedDirection }
    }).then(r => r.data),
    enabled: !!datasetA && !!selectedRoute
  })

  // Porównanie rozkładu jazdy
  const { data: timetableComparison, isLoading: loadingTimetable } = useQuery({
    queryKey: ['compareTimetable', datasetA, datasetB, selectedRoute, selectedStop, selectedDirection, selectedDayType],
    queryFn: () => api.post('/datasets/compare/timetable', {
      dataset_a: datasetA,
      dataset_b: datasetB,
      route_short_name: selectedRoute,
      stop_id: selectedStop,
      direction_id: selectedDirection,
      day_type: selectedDayType
    }).then(r => r.data),
    enabled: !!datasetA && !!datasetB && datasetA !== datasetB && !!selectedRoute && !!selectedStop
  })

  // Polling statusu usuwania
  useEffect(() => {
    if (!deletingTaskId) return

    const interval = setInterval(async () => {
      try {
        const response = await api.get<TaskStatus>(`/tasks/${deletingTaskId}`)
        setDeleteStatus(response.data)

        if (response.data.status === 'completed' || response.data.status === 'error') {
          clearInterval(interval)
          if (response.data.status === 'completed') {
            refetchDatasets()
            queryClient.invalidateQueries({ queryKey: ['stats'] })
            queryClient.invalidateQueries({ queryKey: ['feedInfo'] })
          }
          // Zamknij po 2 sekundach
          setTimeout(() => {
            setDeletingTaskId(null)
            setDeleteStatus(null)
          }, 2000)
        }
      } catch (err) {
        console.error('Błąd pobierania statusu:', err)
      }
    }, 500)

    return () => clearInterval(interval)
  }, [deletingTaskId, refetchDatasets, queryClient])

  // Mutacje do zarządzania datasetami
  const setPrimaryMutation = useMutation({
    mutationFn: (datasetId: number) => api.post(`/datasets/${datasetId}/set-primary`),
    onSuccess: () => {
      refetchDatasets()
      queryClient.invalidateQueries({ queryKey: ['stats'] })
      queryClient.invalidateQueries({ queryKey: ['feedInfo'] })
    }
  })

  const deleteDatasetMutation = useMutation({
    mutationFn: (datasetId: number) => api.delete<{ task_id: string }>(`/datasets/${datasetId}`),
    onSuccess: (response, datasetId) => {
      // Wyczyść zaznaczenie jeśli usunięto wybrany dataset
      if (datasetA === datasetId) setDatasetA(null)
      if (datasetB === datasetId) setDatasetB(null)
      // Rozpocznij polling statusu
      setDeletingTaskId(response.data.task_id)
      setDeleteStatus({ status: 'running', progress: 0, message: 'Rozpoczynanie usuwania...' })
    }
  })

  const datasetAInfo = datasets.find(d => d.id === datasetA)
  const datasetBInfo = datasets.find(d => d.id === datasetB)

  const toggleSection = (section: string) => {
    setExpandedSections(prev => ({ ...prev, [section]: !prev[section] }))
  }

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return '-'
    if (dateStr.length === 8) {
      return `${dateStr.slice(0, 4)}-${dateStr.slice(4, 6)}-${dateStr.slice(6, 8)}`
    }
    return new Date(dateStr).toLocaleDateString('pl-PL')
  }

  const formatDateTime = (dateStr: string | null) => {
    if (!dateStr) return '-'
    const d = new Date(dateStr)
    return d.toLocaleString('pl-PL', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    })
  }

  const canCompare = datasetA && datasetB && datasetA !== datasetB

  // Filtrowanie linii po wyszukiwaniu
  const filteredRoutes = useMemo(() => {
    const routes = routesListA?.routes || []
    if (!routeSearch) return routes.slice(0, 50)
    const search = routeSearch.toLowerCase()
    return routes.filter((r: any) =>
      r.route_short_name?.toLowerCase().includes(search) ||
      r.route_long_name?.toLowerCase().includes(search)
    ).slice(0, 50)
  }, [routesListA, routeSearch])

  // Generowanie raportu tekstowego
  const generateReport = () => {
    if (!routesComparison || !stopsComparison || !datasetAInfo || !datasetBInfo) return ''

    let report = `RAPORT PORÓWNANIA DATASETÓW GTFS\n`
    report += `================================\n\n`
    report += `Data wygenerowania: ${new Date().toLocaleString('pl-PL')}\n\n`

    report += `DATASET A: ${datasetAInfo.name}\n`
    report += `  Źródło: ${datasetAInfo.source_file}\n`
    report += `  Załadowany: ${formatDate(datasetAInfo.loaded_at)}\n`
    report += `  Zakres dat: ${formatDate(datasetAInfo.feed_start_date)} - ${formatDate(datasetAInfo.feed_end_date)}\n`
    report += `  Linie: ${datasetAInfo.routes_count}, Przystanki: ${datasetAInfo.stops_count}, Kursy: ${datasetAInfo.trips_count}\n\n`

    report += `DATASET B: ${datasetBInfo.name}\n`
    report += `  Źródło: ${datasetBInfo.source_file}\n`
    report += `  Załadowany: ${formatDate(datasetBInfo.loaded_at)}\n`
    report += `  Zakres dat: ${formatDate(datasetBInfo.feed_start_date)} - ${formatDate(datasetBInfo.feed_end_date)}\n`
    report += `  Linie: ${datasetBInfo.routes_count}, Przystanki: ${datasetBInfo.stops_count}, Kursy: ${datasetBInfo.trips_count}\n\n`

    report += `PODSUMOWANIE RÓŻNIC\n`
    report += `-------------------\n\n`

    report += `LINIE:\n`
    report += `  Tylko w A: ${routesComparison.summary.only_in_a}\n`
    report += `  Tylko w B: ${routesComparison.summary.only_in_b}\n`
    report += `  Identyczne: ${routesComparison.summary.in_both}\n`
    report += `  Różne dane: ${routesComparison.summary.different}\n\n`

    report += `PRZYSTANKI:\n`
    report += `  Tylko w A: ${stopsComparison.summary.only_in_a}\n`
    report += `  Tylko w B: ${stopsComparison.summary.only_in_b}\n`
    report += `  Identyczne: ${stopsComparison.summary.in_both}\n`
    report += `  Różne dane: ${stopsComparison.summary.different}\n\n`

    if (routesComparison.only_in_a.length > 0) {
      report += `\nLINIE TYLKO W DATASECIE A:\n`
      routesComparison.only_in_a.forEach((r: RouteDiff) => {
        report += `  - ${r.route_short_name}: ${r.route_long_name || ''}\n`
      })
    }

    if (routesComparison.only_in_b.length > 0) {
      report += `\nLINIE TYLKO W DATASECIE B:\n`
      routesComparison.only_in_b.forEach((r: RouteDiff) => {
        report += `  - ${r.route_short_name}: ${r.route_long_name || ''}\n`
      })
    }

    if (routesComparison.different.length > 0) {
      report += `\nLINIE Z RÓŻNICAMI:\n`
      routesComparison.different.forEach((r: RouteDiff) => {
        report += `  ${r.route_short_name}:\n`
        r.differences?.forEach(d => {
          report += `    - ${d.field}: "${d.value_a}" → "${d.value_b}"\n`
        })
      })
    }

    if (stopsComparison.only_in_a.length > 0) {
      report += `\nPRZYSTANKI TYLKO W DATASECIE A (pierwsze 50):\n`
      stopsComparison.only_in_a.slice(0, 50).forEach((s: StopDiff) => {
        report += `  - ${s.stop_id}: ${s.stop_name} (${s.city || ''})\n`
      })
    }

    if (stopsComparison.only_in_b.length > 0) {
      report += `\nPRZYSTANKI TYLKO W DATASECIE B (pierwsze 50):\n`
      stopsComparison.only_in_b.slice(0, 50).forEach((s: StopDiff) => {
        report += `  - ${s.stop_id}: ${s.stop_name} (${s.city || ''})\n`
      })
    }

    if (stopsComparison.different.length > 0) {
      report += `\nPRZYSTANKI Z RÓŻNICAMI (pierwsze 50):\n`
      stopsComparison.different.slice(0, 50).forEach((s: StopDiff) => {
        report += `  ${s.stop_id}:\n`
        report += `    A: ${s.stop_name_a}\n`
        report += `    B: ${s.stop_name_b}\n`
        s.differences?.forEach(d => {
          report += `    - ${d.field}: "${d.value_a}" → "${d.value_b}"\n`
        })
      })
    }

    return report
  }

  const downloadReport = () => {
    const report = generateReport()
    const blob = new Blob([report], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `raport_porownania_${new Date().toISOString().slice(0, 10)}.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      {/* Zarządzanie datasetami */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Database className="w-5 h-5 text-indigo-600" />
            Datasety GTFS
          </h2>
          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                try {
                  const result = await gtfsApi.recalculateStats()
                  alert(result.data.message + (result.data.updated.length > 0
                    ? '\n\nZaktualizowane: ' + result.data.updated.map((u: any) => u.name).join(', ')
                    : ''))
                  refetchDatasets()
                } catch (e: any) {
                  alert('Błąd: ' + (e?.response?.data?.detail || e.message))
                }
              }}
              className="px-3 py-1 text-sm bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 flex items-center gap-1"
              title="Przelicz statystyki dla wszystkich datasetów"
            >
              <RefreshCw className="w-4 h-4" />
              Przelicz statystyki
            </button>
            <button
              onClick={async () => {
                try {
                  const result = await gtfsApi.removeDuplicates()
                  alert(result.data.message + (result.data.removed.length > 0
                    ? '\n\nUsunięte: ' + result.data.removed.map((r: any) => `${r.name} (id=${r.id})`).join(', ')
                    : ''))
                  refetchDatasets()
                  queryClient.invalidateQueries({ queryKey: ['stats'] })
                  queryClient.invalidateQueries({ queryKey: ['feedInfo'] })
                } catch (e: any) {
                  alert('Błąd: ' + (e?.response?.data?.detail || e.message))
                }
              }}
              className="px-3 py-1 text-sm bg-yellow-100 text-yellow-700 rounded-lg hover:bg-yellow-200 flex items-center gap-1"
              title="Usuń zduplikowane datasety"
            >
              <Wrench className="w-4 h-4" />
              Usuń duplikaty
            </button>
          </div>
        </div>

        {/* Pasek postępu usuwania */}
        {deleteStatus && (
          <div className={`mb-4 p-4 rounded-lg border ${
            deleteStatus.status === 'error' ? 'bg-red-50 border-red-200' :
            deleteStatus.status === 'completed' ? 'bg-green-50 border-green-200' :
            'bg-blue-50 border-blue-200'
          }`}>
            <div className="flex items-center gap-3">
              {deleteStatus.status === 'running' && <Loader2 className="w-5 h-5 animate-spin text-blue-600" />}
              {deleteStatus.status === 'completed' && <Check className="w-5 h-5 text-green-600" />}
              {deleteStatus.status === 'error' && <AlertCircle className="w-5 h-5 text-red-600" />}
              <div className="flex-1">
                <p className={`font-medium ${
                  deleteStatus.status === 'error' ? 'text-red-700' :
                  deleteStatus.status === 'completed' ? 'text-green-700' :
                  'text-blue-700'
                }`}>
                  {deleteStatus.message || deleteStatus.error || 'Usuwanie...'}
                </p>
                {deleteStatus.status === 'running' && deleteStatus.progress !== undefined && (
                  <div className="mt-2">
                    <div className="h-2 bg-blue-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-600 transition-all duration-300"
                        style={{ width: `${deleteStatus.progress}%` }}
                      />
                    </div>
                    <p className="text-xs text-blue-500 mt-1">{deleteStatus.progress}%</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {loadingDatasets ? (
          <div className="flex items-center gap-2 text-gray-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Ładowanie...
          </div>
        ) : datasets.length === 0 ? (
          <div className="bg-gray-50 text-gray-500 p-4 rounded-lg text-center">
            Brak załadowanych datasetów. Załaduj pliki GTFS na stronie "Pliki".
          </div>
        ) : (
          <div className="space-y-2">
            {datasets.map(d => (
              <div
                key={d.id}
                className={`flex items-center justify-between p-3 rounded-lg border ${
                  d.is_primary ? 'bg-indigo-50 border-indigo-300' : 'bg-gray-50 border-gray-200'
                }`}
              >
                <div className="flex items-center gap-3">
                  {d.is_primary && <Star className="w-5 h-5 text-indigo-600 fill-current" />}
                  <div>
                    <p className="font-medium text-sm">
                      {d.name}
                      {d.is_primary && <span className="ml-2 text-xs text-indigo-600">(główny)</span>}
                    </p>
                    <p className="text-xs text-gray-500">
                      {d.routes_count} linii, {d.stops_count} przystanków |
                      {formatDate(d.feed_start_date)} - {formatDate(d.feed_end_date)} |
                      Załadowano: {formatDateTime(d.loaded_at)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {!d.is_primary && (
                    <button
                      onClick={() => setPrimaryMutation.mutate(d.id)}
                      disabled={setPrimaryMutation.isPending}
                      className="px-3 py-1 bg-indigo-600 text-white text-sm rounded-lg hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1"
                      title="Ustaw jako główny widok"
                    >
                      <Star className="w-4 h-4" />
                      Główny
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (confirm(`Czy na pewno chcesz usunąć dataset "${d.name}"?\n\nTa operacja może potrwać kilka minut dla dużych datasetów.`)) {
                        deleteDatasetMutation.mutate(d.id)
                      }
                    }}
                    disabled={deleteDatasetMutation.isPending || !!deletingTaskId}
                    className="p-2 text-red-600 hover:bg-red-50 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
                    title="Usuń dataset"
                  >
                    {deletingTaskId ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Trash2 className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Wybór datasetów do porównania */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <h2 className="text-lg font-semibold flex items-center gap-2 mb-4">
          <GitCompare className="w-5 h-5 text-purple-600" />
          Porównanie datasetów
        </h2>

        {loadingDatasets ? (
          <div className="flex items-center gap-2 text-gray-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Ładowanie datasetów...
          </div>
        ) : datasets.length < 2 ? (
          <div className="bg-yellow-50 text-yellow-700 p-4 rounded-lg">
            <AlertCircle className="w-5 h-5 inline mr-2" />
            Potrzebujesz minimum 2 datasetów do porównania. Załaduj pliki GTFS na stronie "Pliki".
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Dataset A */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Dataset A (bazowy)
              </label>
              <select
                value={datasetA || ''}
                onChange={(e) => setDatasetA(e.target.value ? parseInt(e.target.value) : null)}
                className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-purple-500"
              >
                <option value="">Wybierz dataset...</option>
                {datasets.map(d => (
                  <option key={d.id} value={d.id} disabled={d.id === datasetB}>
                    {d.name} ({d.routes_count} linii, {formatDate(d.feed_start_date)})
                  </option>
                ))}
              </select>
              {datasetAInfo && (
                <div className="mt-2 p-3 bg-blue-50 rounded-lg text-sm">
                  <div className="font-medium text-blue-800">{datasetAInfo.name}</div>
                  <div className="text-blue-600">
                    {datasetAInfo.routes_count} linii, {datasetAInfo.stops_count} przystanków
                  </div>
                  <div className="text-blue-500 text-xs">
                    {formatDate(datasetAInfo.feed_start_date)} - {formatDate(datasetAInfo.feed_end_date)}
                  </div>
                  <div className="text-blue-400 text-xs">
                    Załadowano: {formatDateTime(datasetAInfo.loaded_at)}
                  </div>
                </div>
              )}
            </div>

            {/* Dataset B */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Dataset B (porównywany)
              </label>
              <select
                value={datasetB || ''}
                onChange={(e) => setDatasetB(e.target.value ? parseInt(e.target.value) : null)}
                className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-purple-500"
              >
                <option value="">Wybierz dataset...</option>
                {datasets.map(d => (
                  <option key={d.id} value={d.id} disabled={d.id === datasetA}>
                    {d.name} ({d.routes_count} linii, {formatDate(d.feed_start_date)})
                  </option>
                ))}
              </select>
              {datasetBInfo && (
                <div className="mt-2 p-3 bg-green-50 rounded-lg text-sm">
                  <div className="font-medium text-green-800">{datasetBInfo.name}</div>
                  <div className="text-green-600">
                    {datasetBInfo.routes_count} linii, {datasetBInfo.stops_count} przystanków
                  </div>
                  <div className="text-green-500 text-xs">
                    {formatDate(datasetBInfo.feed_start_date)} - {formatDate(datasetBInfo.feed_end_date)}
                  </div>
                  <div className="text-green-400 text-xs">
                    Załadowano: {formatDateTime(datasetBInfo.loaded_at)}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Wyniki porównania */}
      {canCompare && (
        <>
          {/* Tabs */}
          <div className="bg-white rounded-xl shadow-sm">
            <div className="flex border-b">
              {[
                { id: 'summary', label: 'Podsumowanie', icon: FileText },
                { id: 'routes', label: 'Linie', icon: Bus },
                { id: 'stops', label: 'Przystanki', icon: MapPin },
                { id: 'timetable', label: 'Rozkład jazdy', icon: Clock },
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as TabType)}
                  className={`flex items-center gap-2 px-6 py-4 font-medium transition-colors ${
                    activeTab === tab.id
                      ? 'text-purple-600 border-b-2 border-purple-600'
                      : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <tab.icon className="w-4 h-4" />
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="p-6">
              {/* Podsumowanie */}
              {activeTab === 'summary' && (
                <div className="space-y-6">
                  {(loadingRoutes || loadingStops) ? (
                    <div className="flex items-center justify-center py-12">
                      <Loader2 className="w-8 h-8 animate-spin text-purple-600" />
                    </div>
                  ) : routesComparison && stopsComparison ? (
                    <>
                      {/* Statystyki */}
                      <div className="grid grid-cols-2 gap-6">
                        {/* Linie */}
                        <div className="bg-gray-50 rounded-lg p-4">
                          <h3 className="font-semibold text-gray-800 mb-3 flex items-center gap-2">
                            <Bus className="w-5 h-5" />
                            Linie
                          </h3>
                          <div className="space-y-2">
                            <div className="flex justify-between items-center">
                              <span className="text-blue-600">Tylko w A:</span>
                              <span className="font-bold text-blue-600">{routesComparison.summary.only_in_a}</span>
                            </div>
                            <div className="flex justify-between items-center">
                              <span className="text-green-600">Tylko w B:</span>
                              <span className="font-bold text-green-600">{routesComparison.summary.only_in_b}</span>
                            </div>
                            <div className="flex justify-between items-center">
                              <span className="text-yellow-600">Różne dane:</span>
                              <span className="font-bold text-yellow-600">{routesComparison.summary.different}</span>
                            </div>
                            <div className="flex justify-between items-center border-t pt-2">
                              <span className="text-gray-600">Identyczne:</span>
                              <span className="font-bold text-gray-600">{routesComparison.summary.in_both}</span>
                            </div>
                          </div>
                        </div>

                        {/* Przystanki */}
                        <div className="bg-gray-50 rounded-lg p-4">
                          <h3 className="font-semibold text-gray-800 mb-3 flex items-center gap-2">
                            <MapPin className="w-5 h-5" />
                            Przystanki
                          </h3>
                          <div className="space-y-2">
                            <div className="flex justify-between items-center">
                              <span className="text-blue-600">Tylko w A:</span>
                              <span className="font-bold text-blue-600">{stopsComparison.summary.only_in_a}</span>
                            </div>
                            <div className="flex justify-between items-center">
                              <span className="text-green-600">Tylko w B:</span>
                              <span className="font-bold text-green-600">{stopsComparison.summary.only_in_b}</span>
                            </div>
                            <div className="flex justify-between items-center">
                              <span className="text-yellow-600">Różne dane:</span>
                              <span className="font-bold text-yellow-600">{stopsComparison.summary.different}</span>
                            </div>
                            <div className="flex justify-between items-center border-t pt-2">
                              <span className="text-gray-600">Identyczne:</span>
                              <span className="font-bold text-gray-600">{stopsComparison.summary.in_both}</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Wizualizacja */}
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <h4 className="text-sm font-medium text-gray-600 mb-2">Linie - rozkład</h4>
                          <div className="h-8 flex rounded-lg overflow-hidden">
                            <div
                              className="bg-blue-500"
                              style={{ width: `${(routesComparison.summary.only_in_a / (routesComparison.summary.only_in_a + routesComparison.summary.only_in_b + routesComparison.summary.in_both + routesComparison.summary.different)) * 100}%` }}
                              title={`Tylko w A: ${routesComparison.summary.only_in_a}`}
                            />
                            <div
                              className="bg-gray-300"
                              style={{ width: `${(routesComparison.summary.in_both / (routesComparison.summary.only_in_a + routesComparison.summary.only_in_b + routesComparison.summary.in_both + routesComparison.summary.different)) * 100}%` }}
                              title={`Identyczne: ${routesComparison.summary.in_both}`}
                            />
                            <div
                              className="bg-yellow-500"
                              style={{ width: `${(routesComparison.summary.different / (routesComparison.summary.only_in_a + routesComparison.summary.only_in_b + routesComparison.summary.in_both + routesComparison.summary.different)) * 100}%` }}
                              title={`Różne: ${routesComparison.summary.different}`}
                            />
                            <div
                              className="bg-green-500"
                              style={{ width: `${(routesComparison.summary.only_in_b / (routesComparison.summary.only_in_a + routesComparison.summary.only_in_b + routesComparison.summary.in_both + routesComparison.summary.different)) * 100}%` }}
                              title={`Tylko w B: ${routesComparison.summary.only_in_b}`}
                            />
                          </div>
                        </div>
                        <div>
                          <h4 className="text-sm font-medium text-gray-600 mb-2">Przystanki - rozkład</h4>
                          <div className="h-8 flex rounded-lg overflow-hidden">
                            <div
                              className="bg-blue-500"
                              style={{ width: `${(stopsComparison.summary.only_in_a / (stopsComparison.summary.only_in_a + stopsComparison.summary.only_in_b + stopsComparison.summary.in_both + stopsComparison.summary.different)) * 100}%` }}
                            />
                            <div
                              className="bg-gray-300"
                              style={{ width: `${(stopsComparison.summary.in_both / (stopsComparison.summary.only_in_a + stopsComparison.summary.only_in_b + stopsComparison.summary.in_both + stopsComparison.summary.different)) * 100}%` }}
                            />
                            <div
                              className="bg-yellow-500"
                              style={{ width: `${(stopsComparison.summary.different / (stopsComparison.summary.only_in_a + stopsComparison.summary.only_in_b + stopsComparison.summary.in_both + stopsComparison.summary.different)) * 100}%` }}
                            />
                            <div
                              className="bg-green-500"
                              style={{ width: `${(stopsComparison.summary.only_in_b / (stopsComparison.summary.only_in_a + stopsComparison.summary.only_in_b + stopsComparison.summary.in_both + stopsComparison.summary.different)) * 100}%` }}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Legenda */}
                      <div className="flex items-center gap-6 text-sm">
                        <div className="flex items-center gap-2">
                          <div className="w-4 h-4 bg-blue-500 rounded" />
                          <span>Tylko w A</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="w-4 h-4 bg-green-500 rounded" />
                          <span>Tylko w B</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="w-4 h-4 bg-yellow-500 rounded" />
                          <span>Różne dane</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="w-4 h-4 bg-gray-300 rounded" />
                          <span>Identyczne</span>
                        </div>
                      </div>

                      {/* Przycisk pobierania raportu */}
                      <button
                        onClick={downloadReport}
                        className="flex items-center gap-2 px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700"
                      >
                        <Download className="w-4 h-4" />
                        Pobierz raport tekstowy
                      </button>
                    </>
                  ) : null}
                </div>
              )}

              {/* Linie */}
              {activeTab === 'routes' && (
                <div className="space-y-4">
                  {loadingRoutes ? (
                    <div className="flex items-center justify-center py-12">
                      <Loader2 className="w-8 h-8 animate-spin text-purple-600" />
                    </div>
                  ) : routesComparison ? (
                    <>
                      {/* Tylko w A */}
                      {routesComparison.only_in_a.length > 0 && (
                        <div className="border border-blue-200 rounded-lg overflow-hidden">
                          <button
                            onClick={() => toggleSection('routesOnlyA')}
                            className="w-full flex items-center justify-between p-4 bg-blue-50 hover:bg-blue-100"
                          >
                            <span className="font-medium text-blue-800">
                              Tylko w Dataset A ({routesComparison.only_in_a.length})
                            </span>
                            {expandedSections.routesOnlyA ? <ChevronUp /> : <ChevronDown />}
                          </button>
                          {expandedSections.routesOnlyA && (
                            <div className="p-4 max-h-64 overflow-auto">
                              <table className="w-full text-sm">
                                <thead>
                                  <tr className="text-left text-gray-500">
                                    <th className="pb-2">Linia</th>
                                    <th className="pb-2">Nazwa</th>
                                    <th className="pb-2">Typ</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {routesComparison.only_in_a.map((r: RouteDiff) => (
                                    <tr key={r.route_id} className="border-t">
                                      <td className="py-2 font-medium">{r.route_short_name}</td>
                                      <td className="py-2">{r.route_long_name}</td>
                                      <td className="py-2">{r.route_type}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Tylko w B */}
                      {routesComparison.only_in_b.length > 0 && (
                        <div className="border border-green-200 rounded-lg overflow-hidden">
                          <button
                            onClick={() => toggleSection('routesOnlyB')}
                            className="w-full flex items-center justify-between p-4 bg-green-50 hover:bg-green-100"
                          >
                            <span className="font-medium text-green-800">
                              Tylko w Dataset B ({routesComparison.only_in_b.length})
                            </span>
                            {expandedSections.routesOnlyB ? <ChevronUp /> : <ChevronDown />}
                          </button>
                          {expandedSections.routesOnlyB && (
                            <div className="p-4 max-h-64 overflow-auto">
                              <table className="w-full text-sm">
                                <thead>
                                  <tr className="text-left text-gray-500">
                                    <th className="pb-2">Linia</th>
                                    <th className="pb-2">Nazwa</th>
                                    <th className="pb-2">Typ</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {routesComparison.only_in_b.map((r: RouteDiff) => (
                                    <tr key={r.route_id} className="border-t">
                                      <td className="py-2 font-medium">{r.route_short_name}</td>
                                      <td className="py-2">{r.route_long_name}</td>
                                      <td className="py-2">{r.route_type}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Różne */}
                      {routesComparison.different.length > 0 && (
                        <div className="border border-yellow-200 rounded-lg overflow-hidden">
                          <button
                            onClick={() => toggleSection('routesDifferent')}
                            className="w-full flex items-center justify-between p-4 bg-yellow-50 hover:bg-yellow-100"
                          >
                            <span className="font-medium text-yellow-800">
                              Różne dane ({routesComparison.different.length})
                            </span>
                            {expandedSections.routesDifferent ? <ChevronUp /> : <ChevronDown />}
                          </button>
                          {expandedSections.routesDifferent && (
                            <div className="p-4 max-h-96 overflow-auto">
                              {routesComparison.different.map((r: RouteDiff) => (
                                <div key={r.route_short_name} className="mb-4 p-3 bg-white rounded border">
                                  <div className="font-medium text-lg mb-2">Linia {r.route_short_name}</div>
                                  <table className="w-full text-sm">
                                    <thead>
                                      <tr className="text-left text-gray-500">
                                        <th className="pb-1">Pole</th>
                                        <th className="pb-1">Dataset A</th>
                                        <th className="pb-1">Dataset B</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {r.differences?.map((d, i) => (
                                        <tr key={i} className="border-t">
                                          <td className="py-1 font-medium">{d.field}</td>
                                          <td className="py-1 text-blue-600">{d.value_a || '-'}</td>
                                          <td className="py-1 text-green-600">{d.value_b || '-'}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {routesComparison.only_in_a.length === 0 &&
                       routesComparison.only_in_b.length === 0 &&
                       routesComparison.different.length === 0 && (
                        <div className="text-center py-8 text-gray-500">
                          <Check className="w-12 h-12 mx-auto mb-2 text-green-500" />
                          Wszystkie linie są identyczne w obu datasetach
                        </div>
                      )}
                    </>
                  ) : null}
                </div>
              )}

              {/* Przystanki */}
              {activeTab === 'stops' && (
                <div className="space-y-4">
                  {loadingStops ? (
                    <div className="flex items-center justify-center py-12">
                      <Loader2 className="w-8 h-8 animate-spin text-purple-600" />
                    </div>
                  ) : stopsComparison ? (
                    <>
                      {/* Tylko w A */}
                      {stopsComparison.only_in_a.length > 0 && (
                        <div className="border border-blue-200 rounded-lg overflow-hidden">
                          <button
                            onClick={() => toggleSection('stopsOnlyA')}
                            className="w-full flex items-center justify-between p-4 bg-blue-50 hover:bg-blue-100"
                          >
                            <span className="font-medium text-blue-800">
                              Tylko w Dataset A ({stopsComparison.summary.only_in_a})
                            </span>
                            {expandedSections.stopsOnlyA ? <ChevronUp /> : <ChevronDown />}
                          </button>
                          {expandedSections.stopsOnlyA && (
                            <div className="p-4 max-h-64 overflow-auto">
                              <table className="w-full text-sm">
                                <thead>
                                  <tr className="text-left text-gray-500">
                                    <th className="pb-2">ID</th>
                                    <th className="pb-2">Nazwa</th>
                                    <th className="pb-2">Miasto</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {stopsComparison.only_in_a.map((s: StopDiff) => (
                                    <tr key={s.stop_id} className="border-t">
                                      <td className="py-2 font-mono text-xs">{s.stop_id}</td>
                                      <td className="py-2">{s.stop_name}</td>
                                      <td className="py-2">{s.city}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Tylko w B */}
                      {stopsComparison.only_in_b.length > 0 && (
                        <div className="border border-green-200 rounded-lg overflow-hidden">
                          <button
                            onClick={() => toggleSection('stopsOnlyB')}
                            className="w-full flex items-center justify-between p-4 bg-green-50 hover:bg-green-100"
                          >
                            <span className="font-medium text-green-800">
                              Tylko w Dataset B ({stopsComparison.summary.only_in_b})
                            </span>
                            {expandedSections.stopsOnlyB ? <ChevronUp /> : <ChevronDown />}
                          </button>
                          {expandedSections.stopsOnlyB && (
                            <div className="p-4 max-h-64 overflow-auto">
                              <table className="w-full text-sm">
                                <thead>
                                  <tr className="text-left text-gray-500">
                                    <th className="pb-2">ID</th>
                                    <th className="pb-2">Nazwa</th>
                                    <th className="pb-2">Miasto</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {stopsComparison.only_in_b.map((s: StopDiff) => (
                                    <tr key={s.stop_id} className="border-t">
                                      <td className="py-2 font-mono text-xs">{s.stop_id}</td>
                                      <td className="py-2">{s.stop_name}</td>
                                      <td className="py-2">{s.city}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Różne */}
                      {stopsComparison.different.length > 0 && (
                        <div className="border border-yellow-200 rounded-lg overflow-hidden">
                          <button
                            onClick={() => toggleSection('stopsDifferent')}
                            className="w-full flex items-center justify-between p-4 bg-yellow-50 hover:bg-yellow-100"
                          >
                            <span className="font-medium text-yellow-800">
                              Różne dane ({stopsComparison.summary.different})
                            </span>
                            {expandedSections.stopsDifferent ? <ChevronUp /> : <ChevronDown />}
                          </button>
                          {expandedSections.stopsDifferent && (
                            <div className="p-4 max-h-96 overflow-auto">
                              <table className="w-full text-sm">
                                <thead>
                                  <tr className="text-left text-gray-500">
                                    <th className="pb-2">ID</th>
                                    <th className="pb-2">Nazwa w A</th>
                                    <th className="pb-2">Nazwa w B</th>
                                    <th className="pb-2">Różnice</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {stopsComparison.different.map((s: StopDiff) => (
                                    <tr key={s.stop_id} className="border-t">
                                      <td className="py-2 font-mono text-xs">{s.stop_id}</td>
                                      <td className="py-2 text-blue-600">{s.stop_name_a}</td>
                                      <td className="py-2 text-green-600">{s.stop_name_b}</td>
                                      <td className="py-2 text-xs">
                                        {s.differences?.map(d => d.field).join(', ')}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}

                      {stopsComparison.only_in_a.length === 0 &&
                       stopsComparison.only_in_b.length === 0 &&
                       stopsComparison.different.length === 0 && (
                        <div className="text-center py-8 text-gray-500">
                          <Check className="w-12 h-12 mx-auto mb-2 text-green-500" />
                          Wszystkie przystanki są identyczne w obu datasetach
                        </div>
                      )}
                    </>
                  ) : null}
                </div>
              )}

              {/* Rozkład jazdy */}
              {activeTab === 'timetable' && (
                <div className="space-y-6">
                  {/* Wybór linii */}
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        Wyszukaj linię
                      </label>
                      <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                        <input
                          type="text"
                          value={routeSearch}
                          onChange={(e) => setRouteSearch(e.target.value)}
                          placeholder="Wpisz numer lub nazwę..."
                          className="w-full pl-10 pr-3 py-2 border rounded-lg focus:ring-2 focus:ring-purple-500"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        Wybierz linię
                      </label>
                      <select
                        value={selectedRoute}
                        onChange={(e) => {
                          setSelectedRoute(e.target.value)
                          setSelectedStop('')
                        }}
                        className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-purple-500"
                      >
                        <option value="">Wybierz linię...</option>
                        {filteredRoutes.map((r: any) => (
                          <option key={r.route_id} value={r.route_short_name}>
                            {r.route_short_name} - {r.route_long_name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        Kierunek
                      </label>
                      <select
                        value={selectedDirection}
                        onChange={(e) => {
                          setSelectedDirection(parseInt(e.target.value))
                          setSelectedStop('')
                        }}
                        className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-purple-500"
                      >
                        <option value={0}>Kierunek 0</option>
                        <option value={1}>Kierunek 1</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        Typ dnia
                      </label>
                      <select
                        value={selectedDayType}
                        onChange={(e) => setSelectedDayType(e.target.value)}
                        className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-purple-500"
                      >
                        <option value="weekday">Dzień roboczy</option>
                        <option value="saturday">Sobota</option>
                        <option value="sunday">Niedziela</option>
                      </select>
                    </div>
                  </div>

                  {/* Wybór przystanku */}
                  {selectedRoute && routeStopsA?.stops && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        Wybierz przystanek
                      </label>
                      <select
                        value={selectedStop}
                        onChange={(e) => setSelectedStop(e.target.value)}
                        className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-purple-500"
                      >
                        <option value="">Wybierz przystanek...</option>
                        {routeStopsA.stops.map((s: any, idx: number) => (
                          <option key={s.stop_id} value={s.stop_id}>
                            {idx + 1}. {s.stop_name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Wyniki porównania */}
                  {loadingTimetable ? (
                    <div className="flex items-center justify-center py-12">
                      <Loader2 className="w-8 h-8 animate-spin text-purple-600" />
                    </div>
                  ) : timetableComparison ? (
                    <div className="space-y-4">
                      {/* Podsumowanie */}
                      <div className="grid grid-cols-3 gap-4 text-center">
                        <div className="bg-blue-50 rounded-lg p-4">
                          <div className="text-2xl font-bold text-blue-600">{timetableComparison.summary.total_a}</div>
                          <div className="text-sm text-blue-500">Odjazdów w A</div>
                        </div>
                        <div className="bg-green-50 rounded-lg p-4">
                          <div className="text-2xl font-bold text-green-600">{timetableComparison.summary.total_b}</div>
                          <div className="text-sm text-green-500">Odjazdów w B</div>
                        </div>
                        <div className="bg-gray-50 rounded-lg p-4">
                          <div className="text-2xl font-bold text-gray-600">{timetableComparison.summary.in_both}</div>
                          <div className="text-sm text-gray-500">Wspólnych</div>
                        </div>
                      </div>

                      {/* Zestawienie czasów */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {/* Tylko w A */}
                        <div className="border border-blue-200 rounded-lg">
                          <div className="bg-blue-50 px-4 py-2 border-b border-blue-200">
                            <h4 className="font-medium text-blue-800">
                              Tylko w A ({timetableComparison.summary.only_in_a})
                            </h4>
                          </div>
                          <div className="p-4 max-h-64 overflow-auto">
                            {timetableComparison.only_in_a.length === 0 ? (
                              <p className="text-gray-400 text-sm">Brak</p>
                            ) : (
                              <div className="flex flex-wrap gap-2">
                                {timetableComparison.only_in_a.map((time: string) => (
                                  <span key={time} className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-sm font-mono">
                                    {time.slice(0, 5)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Wspólne */}
                        <div className="border border-gray-200 rounded-lg">
                          <div className="bg-gray-50 px-4 py-2 border-b border-gray-200">
                            <h4 className="font-medium text-gray-800">
                              Wspólne ({timetableComparison.summary.in_both})
                            </h4>
                          </div>
                          <div className="p-4 max-h-64 overflow-auto">
                            {timetableComparison.in_both.length === 0 ? (
                              <p className="text-gray-400 text-sm">Brak</p>
                            ) : (
                              <div className="flex flex-wrap gap-2">
                                {timetableComparison.in_both.map((time: string) => (
                                  <span key={time} className="px-2 py-1 bg-gray-100 text-gray-700 rounded text-sm font-mono">
                                    {time.slice(0, 5)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Tylko w B */}
                        <div className="border border-green-200 rounded-lg">
                          <div className="bg-green-50 px-4 py-2 border-b border-green-200">
                            <h4 className="font-medium text-green-800">
                              Tylko w B ({timetableComparison.summary.only_in_b})
                            </h4>
                          </div>
                          <div className="p-4 max-h-64 overflow-auto">
                            {timetableComparison.only_in_b.length === 0 ? (
                              <p className="text-gray-400 text-sm">Brak</p>
                            ) : (
                              <div className="flex flex-wrap gap-2">
                                {timetableComparison.only_in_b.map((time: string) => (
                                  <span key={time} className="px-2 py-1 bg-green-100 text-green-700 rounded text-sm font-mono">
                                    {time.slice(0, 5)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : selectedRoute && selectedStop ? (
                    <div className="text-center py-8 text-gray-500">
                      Wybierz linię i przystanek, aby porównać rozkłady jazdy
                    </div>
                  ) : (
                    <div className="text-center py-8 text-gray-500">
                      <Clock className="w-12 h-12 mx-auto mb-2 text-gray-300" />
                      Wybierz linię i przystanek, aby porównać czasy odjazdu
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
