import { useState } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { History, Layers, Database, Download, Check, AlertCircle, Loader2, Trash2, Calendar, FileArchive, ChevronDown, ChevronUp } from 'lucide-react'
import { logsApi, OperationLog } from '../services/api'

function formatDate(dateStr: string | null): string {
  if (!dateStr) return '-'
  const date = new Date(dateStr)
  return date.toLocaleString('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function formatGtfsDate(dateStr: string | null): string {
  if (!dateStr || dateStr.length !== 8) return '-'
  return `${dateStr.slice(0, 4)}-${dateStr.slice(4, 6)}-${dateStr.slice(6, 8)}`
}

function formatDuration(start: string, end: string | null): string {
  if (!end) return 'W trakcie...'
  const startDate = new Date(start)
  const endDate = new Date(end)
  const diff = Math.round((endDate.getTime() - startDate.getTime()) / 1000)
  if (diff < 60) return `${diff}s`
  const mins = Math.floor(diff / 60)
  const secs = diff % 60
  return `${mins}m ${secs}s`
}

function formatNumber(num: number | null): string {
  if (num === null || num === undefined) return '-'
  return num.toLocaleString('pl-PL')
}

function LogRow({ log }: { log: OperationLog }) {
  const [expanded, setExpanded] = useState(false)

  const getIcon = () => {
    switch (log.operation_type) {
      case 'merge': return <Layers className="w-5 h-5 text-green-600" />
      case 'load': return <Database className="w-5 h-5 text-purple-600" />
      case 'download': return <Download className="w-5 h-5 text-blue-600" />
      default: return <History className="w-5 h-5 text-gray-600" />
    }
  }

  const getStatusBadge = () => {
    switch (log.status) {
      case 'success':
        return <span className="flex items-center gap-1 text-green-600 text-sm"><Check className="w-4 h-4" /> Sukces</span>
      case 'error':
        return <span className="flex items-center gap-1 text-red-600 text-sm"><AlertCircle className="w-4 h-4" /> Błąd</span>
      case 'running':
        return <span className="flex items-center gap-1 text-blue-600 text-sm"><Loader2 className="w-4 h-4 animate-spin" /> W trakcie</span>
      default:
        return null
    }
  }

  const getOperationName = () => {
    switch (log.operation_type) {
      case 'merge': return 'Scalanie plików'
      case 'load': return 'Ładowanie do bazy'
      case 'download': return 'Pobieranie plików'
      default: return log.operation_type
    }
  }

  return (
    <div className={`border rounded-lg overflow-hidden ${
      log.status === 'error' ? 'border-red-200 bg-red-50' :
      log.status === 'running' ? 'border-blue-200 bg-blue-50' :
      'border-gray-200 bg-white'
    }`}>
      <div
        className="p-4 flex items-center gap-4 cursor-pointer hover:bg-gray-50"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex-shrink-0">{getIcon()}</div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-3">
            <span className="font-medium">{getOperationName()}</span>
            {getStatusBadge()}
          </div>
          <div className="text-sm text-gray-500 mt-1">
            {formatDate(log.started_at)} | Czas: {formatDuration(log.started_at, log.finished_at)}
          </div>
        </div>

        {log.status === 'success' && (log.routes_count || log.stops_count) && (
          <div className="hidden md:flex items-center gap-4 text-sm text-gray-600">
            {log.routes_count !== null && <span>Linie: {formatNumber(log.routes_count)}</span>}
            {log.stops_count !== null && <span>Przystanki: {formatNumber(log.stops_count)}</span>}
            {log.trips_count !== null && <span>Kursy: {formatNumber(log.trips_count)}</span>}
          </div>
        )}

        <div className="flex-shrink-0">
          {expanded ? <ChevronUp className="w-5 h-5 text-gray-400" /> : <ChevronDown className="w-5 h-5 text-gray-400" />}
        </div>
      </div>

      {expanded && (
        <div className="border-t border-gray-200 p-4 bg-gray-50 space-y-4">
          {/* Pliki źródłowe */}
          {log.source_files && log.source_files.length > 0 && (
            <div>
              <h4 className="text-sm font-medium text-gray-700 mb-2">Pliki źródłowe:</h4>
              <div className="flex flex-wrap gap-2">
                {log.source_files.map((file, i) => (
                  <span key={i} className="inline-flex items-center gap-1 px-2 py-1 bg-white rounded border text-sm">
                    <FileArchive className="w-4 h-4 text-gray-400" />
                    {file}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Plik wynikowy */}
          {log.result_file && (
            <div>
              <h4 className="text-sm font-medium text-gray-700 mb-2">Plik wynikowy:</h4>
              <span className="inline-flex items-center gap-1 px-2 py-1 bg-green-100 text-green-800 rounded border border-green-200 text-sm">
                <FileArchive className="w-4 h-4" />
                {log.result_file}
              </span>
            </div>
          )}

          {/* Statystyki */}
          {log.status === 'success' && (log.routes_count || log.stops_count) && (
            <div>
              <h4 className="text-sm font-medium text-gray-700 mb-2">Statystyki:</h4>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div className="bg-white p-3 rounded border">
                  <p className="text-xs text-gray-500">Linie</p>
                  <p className="text-lg font-semibold">{formatNumber(log.routes_count)}</p>
                </div>
                <div className="bg-white p-3 rounded border">
                  <p className="text-xs text-gray-500">Przystanki</p>
                  <p className="text-lg font-semibold">{formatNumber(log.stops_count)}</p>
                </div>
                <div className="bg-white p-3 rounded border">
                  <p className="text-xs text-gray-500">Kursy</p>
                  <p className="text-lg font-semibold">{formatNumber(log.trips_count)}</p>
                </div>
                <div className="bg-white p-3 rounded border">
                  <p className="text-xs text-gray-500">Odjazdy</p>
                  <p className="text-lg font-semibold">{formatNumber(log.stop_times_count)}</p>
                </div>
                <div className="bg-white p-3 rounded border">
                  <p className="text-xs text-gray-500">Serwisy</p>
                  <p className="text-lg font-semibold">{formatNumber(log.calendar_count)}</p>
                </div>
              </div>
            </div>
          )}

          {/* Daty GTFS */}
          {(log.feed_start_date || log.feed_end_date) && (
            <div>
              <h4 className="text-sm font-medium text-gray-700 mb-2">Zakres dat rozkładu:</h4>
              <div className="flex items-center gap-2 text-sm">
                <Calendar className="w-4 h-4 text-gray-400" />
                <span>{formatGtfsDate(log.feed_start_date)} - {formatGtfsDate(log.feed_end_date)}</span>
                {log.feed_version && (
                  <span className="text-gray-500">| Wersja: {log.feed_version}</span>
                )}
              </div>
            </div>
          )}

          {/* Błąd */}
          {log.error_message && (
            <div>
              <h4 className="text-sm font-medium text-red-700 mb-2">Błąd:</h4>
              <div className="p-3 bg-red-100 rounded border border-red-200 text-red-800 text-sm font-mono">
                {log.error_message}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default function LogsPage() {
  const [filter, setFilter] = useState<string>('')

  const { data: logs, isLoading, refetch } = useQuery({
    queryKey: ['logs', filter],
    queryFn: () => logsApi.getLogs(filter || undefined, 100).then(r => r.data)
  })

  const clearMutation = useMutation({
    mutationFn: () => logsApi.clearLogs(),
    onSuccess: () => refetch()
  })

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <History className="w-5 h-5 text-gray-600" />
            Historia operacji
          </h2>

          <div className="flex items-center gap-3">
            {/* Filtr */}
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500"
            >
              <option value="">Wszystkie operacje</option>
              <option value="merge">Scalanie</option>
              <option value="load">Ładowanie</option>
              <option value="download">Pobieranie</option>
            </select>

            {/* Usuń logi */}
            {logs && logs.length > 0 && (
              <button
                onClick={() => {
                  if (confirm('Czy na pewno chcesz usunąć wszystkie logi?')) {
                    clearMutation.mutate()
                  }
                }}
                disabled={clearMutation.isPending}
                className="px-3 py-2 text-red-600 hover:bg-red-50 rounded-lg text-sm flex items-center gap-2"
              >
                <Trash2 className="w-4 h-4" />
                Wyczyść
              </button>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-gray-400" />
          </div>
        ) : logs && logs.length > 0 ? (
          <div className="space-y-3">
            {logs.map(log => (
              <LogRow key={log.id} log={log} />
            ))}
          </div>
        ) : (
          <div className="text-center py-12">
            <History className="w-12 h-12 text-gray-300 mx-auto mb-3" />
            <p className="text-gray-500">Brak logów operacji</p>
            <p className="text-gray-400 text-sm mt-1">Logi pojawią się po wykonaniu scalania lub ładowania danych</p>
          </div>
        )}
      </div>
    </div>
  )
}
