import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Database, Server, Download, Loader2, Check, AlertCircle, FileArchive,
  Calendar, Clock, Play, History, ChevronDown, ChevronUp, Settings, XCircle, StopCircle,
  RefreshCw, Trash2, FileText, Link
} from 'lucide-react'
import { agcApi, AgcBackup, AgcTask, AgcScheduleConfig, LocalAgcBackup, AgcGtfsConfig, filesApi } from '../services/api'

export default function AgcPage() {
  const queryClient = useQueryClient()
  const [selectedBackup, setSelectedBackup] = useState<string | null>(null)
  const [daysAhead, setDaysAhead] = useState(14)
  const [showHistory, setShowHistory] = useState(false)
  const [showSchedule, setShowSchedule] = useState(false)
  const [showConfig, setShowConfig] = useState(false)
  const [pollingTaskId, setPollingTaskId] = useState<string | null>(null)
  const [downloadTaskId, setDownloadTaskId] = useState<string | null>(null)

  // Pobierz status SQL Server
  const { data: mssqlStatus, isLoading: statusLoading } = useQuery({
    queryKey: ['agcStatus'],
    queryFn: () => agcApi.getStatus().then(r => r.data),
    refetchInterval: 30000
  })

  // Pobierz listę backupów ze SFTP
  const { data: backupsData, isLoading: backupsLoading, refetch: refetchBackups } = useQuery({
    queryKey: ['agcBackups'],
    queryFn: () => agcApi.getBackups(30).then(r => r.data),
    enabled: mssqlStatus?.status === 'connected'
  })

  // Pobierz listę lokalnych backupów
  const { data: localBackupsData, refetch: refetchLocalBackups } = useQuery({
    queryKey: ['agcLocalBackups'],
    queryFn: () => agcApi.getLocalBackups().then(r => r.data),
    enabled: mssqlStatus?.status === 'connected'
  })

  // Status pobierania
  const { data: downloadStatus } = useQuery({
    queryKey: ['downloadStatus', downloadTaskId],
    queryFn: () => filesApi.getTaskStatus(downloadTaskId!).then(r => r.data),
    enabled: !!downloadTaskId,
    refetchInterval: downloadTaskId ? 1000 : false
  })

  // Pobierz aktualnie działające zadanie
  const { data: runningTaskData, refetch: refetchRunning } = useQuery({
    queryKey: ['agcRunningTask'],
    queryFn: () => agcApi.getRunningTask().then(r => r.data),
    refetchInterval: pollingTaskId ? 1000 : 5000
  })

  // Pobierz historię zadań
  const { data: tasksData, refetch: refetchTasks } = useQuery({
    queryKey: ['agcTasks'],
    queryFn: () => agcApi.getTasks(10).then(r => r.data),
    enabled: showHistory
  })

  // Pobierz harmonogram
  const { data: scheduleData } = useQuery({
    queryKey: ['agcSchedule'],
    queryFn: () => agcApi.getSchedule().then(r => r.data),
    enabled: showSchedule
  })

  // Pobierz konfigurację GTFS
  const { data: configData } = useQuery({
    queryKey: ['agcConfig'],
    queryFn: () => agcApi.getConfig().then(r => r.data),
    enabled: showConfig
  })

  // Mutacja konwersji
  const convertMutation = useMutation({
    mutationFn: ({ filename, days }: { filename: string; days: number }) =>
      agcApi.convert(filename, days),
    onSuccess: (response) => {
      setPollingTaskId(response.data.task_id)
      refetchRunning()
    }
  })

  // Mutacja pobierania backupu
  const downloadMutation = useMutation({
    mutationFn: (filename: string) => agcApi.downloadBackup(filename),
    onSuccess: (response) => {
      setDownloadTaskId(response.data.task_id)
    }
  })

  // Mutacja usuwania lokalnego backupu
  const deleteLocalMutation = useMutation({
    mutationFn: (filename: string) => agcApi.deleteLocalBackup(filename),
    onSuccess: () => {
      refetchLocalBackups()
    }
  })

  // Mutacja anulowania
  const cancelMutation = useMutation({
    mutationFn: (taskId: string) => agcApi.cancelTask(taskId),
    onSuccess: () => {
      setPollingTaskId(null)
      refetchRunning()
      refetchTasks()
    }
  })

  // Mutacja harmonogramu
  const scheduleMutation = useMutation({
    mutationFn: (config: AgcScheduleConfig) => agcApi.saveSchedule(config),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['agcSchedule'] })
    }
  })

  // Aktywne zadanie (z pollingu lub bazy)
  const activeTask = runningTaskData?.task

  // Zakończ polling gdy zadanie się skończy
  useEffect(() => {
    if (activeTask && (activeTask.status === 'completed' || activeTask.status === 'error' || activeTask.status === 'cancelled')) {
      setPollingTaskId(null)
      refetchTasks()
      // Odśwież dane datasetów w całej aplikacji
      queryClient.invalidateQueries({ queryKey: ['datasets'] })
      queryClient.invalidateQueries({ queryKey: ['feedInfo'] })
      queryClient.invalidateQueries({ queryKey: ['stats'] })
    }
  }, [activeTask?.status, refetchTasks, queryClient])

  const handleCancel = () => {
    if (activeTask) {
      cancelMutation.mutate(activeTask.task_id)
    }
  }

  // Zakończ polling pobierania gdy się skończy
  useEffect(() => {
    if (downloadStatus && (downloadStatus.status === 'completed' || downloadStatus.status === 'error')) {
      setDownloadTaskId(null)
      refetchLocalBackups()
    }
  }, [downloadStatus?.status, refetchLocalBackups])

  // Sprawdź czy backup jest pobrany lokalnie
  const isLocalBackup = (filename: string) => {
    return localBackupsData?.backups?.some(b => b.filename === filename)
  }

  const handleDownloadBackup = (filename: string) => {
    downloadMutation.mutate(filename)
  }

  const handleConvert = () => {
    if (selectedBackup) {
      convertMutation.mutate({ filename: selectedBackup, days: daysAhead })
    }
  }

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
    return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
  }

  const formatDuration = (start: string | null, end: string | null) => {
    if (!start) return '-'
    const startDate = new Date(start)
    const endDate = end ? new Date(end) : new Date()
    const diff = Math.floor((endDate.getTime() - startDate.getTime()) / 1000)
    const min = Math.floor(diff / 60)
    const sec = diff % 60
    return `${min}m ${sec}s`
  }

  const formatDateTime = (dateStr: string | null) => {
    if (!dateStr) return '-'
    try {
      const date = new Date(dateStr)
      return date.toLocaleString('pl-PL', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      })
    } catch {
      return dateStr
    }
  }

  const isConverting = activeTask?.status === 'running'

  return (
    <div className="space-y-6">
      {/* Status SQL Server */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <h2 className="text-lg font-semibold flex items-center gap-2 mb-4">
          <Server className="w-5 h-5 text-gray-600" />
          Status SQL Server
        </h2>

        {statusLoading ? (
          <div className="flex items-center gap-2 text-gray-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Sprawdzanie połączenia...
          </div>
        ) : mssqlStatus?.status === 'connected' ? (
          <div className="flex items-center gap-2 text-green-600">
            <Check className="w-5 h-5" />
            Połączono z serwerem: {mssqlStatus.server}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-red-600">
              <AlertCircle className="w-5 h-5" />
              Brak połączenia z SQL Server
            </div>
            <p className="text-sm text-gray-500">
              Uruchom SQL Server poleceniem: <code className="bg-gray-100 px-2 py-1 rounded">docker compose --profile agc up -d</code>
            </p>
          </div>
        )}
      </div>

      {/* Aktywne zadanie */}
      {activeTask && (
        <div className={`bg-white rounded-xl shadow-sm p-6 border-l-4 ${
          activeTask.status === 'cancelled' ? 'border-yellow-500' : 'border-blue-500'
        }`}>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              {activeTask.status === 'running' && <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />}
              {activeTask.status === 'completed' && <Check className="w-5 h-5 text-green-600" />}
              {activeTask.status === 'error' && <AlertCircle className="w-5 h-5 text-red-600" />}
              {activeTask.status === 'cancelled' && <XCircle className="w-5 h-5 text-yellow-600" />}
              {activeTask.status === 'running' ? 'Trwa konwersja' :
               activeTask.status === 'completed' ? 'Konwersja zakończona' :
               activeTask.status === 'cancelled' ? 'Konwersja anulowana' : 'Błąd konwersji'}
            </h2>

            {activeTask.status === 'running' && (
              <button
                onClick={handleCancel}
                disabled={cancelMutation.isPending}
                className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 flex items-center gap-2"
              >
                {cancelMutation.isPending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <StopCircle className="w-4 h-4" />
                )}
                Anuluj
              </button>
            )}
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-gray-500">Backup:</span>
              <span className="font-mono">{activeTask.backup_filename}</span>
            </div>

            <div className="flex items-center justify-between text-sm">
              <span className="text-gray-500">Dni w przód:</span>
              <span>{activeTask.days_ahead}</span>
            </div>

            {activeTask.status === 'running' && (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-600">{activeTask.progress_message || 'Przetwarzanie...'}</span>
                    <span className="font-medium">{activeTask.progress}%</span>
                  </div>
                  <div className="w-full bg-gray-200 rounded-full h-3">
                    <div
                      className="bg-blue-600 h-3 rounded-full transition-all duration-300"
                      style={{ width: `${activeTask.progress}%` }}
                    />
                  </div>
                </div>

                {activeTask.current_step && (
                  <div className="text-xs text-gray-400">
                    Etap: {activeTask.current_step}
                  </div>
                )}

                <div className="text-xs text-gray-400">
                  Czas trwania: {formatDuration(activeTask.started_at, null)}
                </div>
              </>
            )}

            {activeTask.status === 'completed' && (
              <div className="bg-green-50 p-4 rounded-lg space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-green-700 font-medium">Utworzono: {activeTask.result_file}</span>
                  <span className="text-xs text-green-600">{formatDuration(activeTask.started_at, activeTask.finished_at)}</span>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-sm">
                  <div className="bg-white rounded p-2 text-center">
                    <div className="text-lg font-semibold text-gray-800">{activeTask.routes_count?.toLocaleString()}</div>
                    <div className="text-xs text-gray-500">Linii</div>
                  </div>
                  <div className="bg-white rounded p-2 text-center">
                    <div className="text-lg font-semibold text-gray-800">{activeTask.stops_count?.toLocaleString()}</div>
                    <div className="text-xs text-gray-500">Przystanków</div>
                  </div>
                  <div className="bg-white rounded p-2 text-center">
                    <div className="text-lg font-semibold text-gray-800">{activeTask.trips_count?.toLocaleString()}</div>
                    <div className="text-xs text-gray-500">Kursów</div>
                  </div>
                  <div className="bg-white rounded p-2 text-center">
                    <div className="text-lg font-semibold text-gray-800">{activeTask.stop_times_count?.toLocaleString()}</div>
                    <div className="text-xs text-gray-500">Odjazdów</div>
                  </div>
                  <div className="bg-white rounded p-2 text-center">
                    <div className="text-lg font-semibold text-gray-800">{activeTask.calendar_count?.toLocaleString()}</div>
                    <div className="text-xs text-gray-500">Dni</div>
                  </div>
                </div>

                {activeTask.feed_start_date && activeTask.feed_end_date && (
                  <div className="text-sm text-green-600">
                    Zakres dat: {activeTask.feed_start_date.slice(0, 4)}-{activeTask.feed_start_date.slice(4, 6)}-{activeTask.feed_start_date.slice(6, 8)}
                    {' - '}
                    {activeTask.feed_end_date.slice(0, 4)}-{activeTask.feed_end_date.slice(4, 6)}-{activeTask.feed_end_date.slice(6, 8)}
                  </div>
                )}
              </div>
            )}

            {activeTask.status === 'error' && (
              <div className="bg-red-50 p-4 rounded-lg text-red-700">
                {activeTask.error_message}
              </div>
            )}

            {activeTask.status === 'cancelled' && (
              <div className="bg-yellow-50 p-4 rounded-lg text-yellow-700">
                Konwersja została anulowana przez użytkownika
              </div>
            )}
          </div>
        </div>
      )}

      {/* Status pobierania */}
      {downloadTaskId && downloadStatus && (
        <div className="bg-white rounded-xl shadow-sm p-6 border-l-4 border-purple-500">
          <h2 className="text-lg font-semibold flex items-center gap-2 mb-4">
            <Download className="w-5 h-5 text-purple-600 animate-pulse" />
            Pobieranie backupu
          </h2>
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-gray-600">{downloadStatus.message || 'Pobieranie...'}</span>
              <span className="font-medium">{downloadStatus.progress || 0}%</span>
            </div>
            <div className="w-full bg-gray-200 rounded-full h-3">
              <div
                className="bg-purple-600 h-3 rounded-full transition-all duration-300"
                style={{ width: `${downloadStatus.progress || 0}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Lista backupów */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Database className="w-5 h-5 text-gray-600" />
            Backupy AGC (SFTP)
          </h2>
          <button
            onClick={() => refetchBackups()}
            disabled={backupsLoading}
            className="p-2 hover:bg-gray-100 rounded-lg disabled:opacity-50"
            title="Odśwież listę"
          >
            <RefreshCw className={`w-4 h-4 ${backupsLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {mssqlStatus?.status !== 'connected' ? (
          <p className="text-gray-500">Połącz się z SQL Server aby zobaczyć backupy</p>
        ) : backupsLoading ? (
          <div className="flex items-center gap-2 text-gray-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Ładowanie listy backupów...
          </div>
        ) : !backupsData?.backups?.length ? (
          <p className="text-gray-500">Brak dostępnych backupów w folderze /agc/BAK</p>
        ) : (
          <div className="space-y-4">
            <div className="border rounded-lg overflow-hidden max-h-80 overflow-y-auto">
              <table className="w-full">
                <thead className="bg-gray-50 sticky top-0">
                  <tr>
                    <th className="w-10 px-4 py-2"></th>
                    <th className="text-left px-4 py-2 text-sm font-medium text-gray-600">Nazwa pliku</th>
                    <th className="text-left px-4 py-2 text-sm font-medium text-gray-600">Data</th>
                    <th className="text-left px-4 py-2 text-sm font-medium text-gray-600">Status</th>
                    <th className="text-right px-4 py-2 text-sm font-medium text-gray-600">Rozmiar</th>
                    <th className="w-20 px-4 py-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {backupsData.backups.map((backup: AgcBackup) => (
                    <tr
                      key={backup.filename}
                      className={`hover:bg-gray-50 cursor-pointer ${selectedBackup === backup.filename ? 'bg-blue-50' : ''}`}
                      onClick={() => setSelectedBackup(backup.filename)}
                    >
                      <td className="px-4 py-3">
                        <input
                          type="radio"
                          checked={selectedBackup === backup.filename}
                          onChange={() => setSelectedBackup(backup.filename)}
                          className="w-4 h-4 text-blue-600"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <FileArchive className="w-4 h-4 text-gray-400" />
                          <span className="font-mono text-sm">{backup.filename}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 text-gray-600">
                          <Calendar className="w-4 h-4" />
                          {backup.date}
                          {backup.date_raw && (
                            <span className="text-xs text-gray-400">
                              {new Date(backup.date_raw).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {isLocalBackup(backup.filename) ? (
                          <span className="inline-flex items-center gap-1 px-2 py-1 bg-green-100 text-green-700 text-xs rounded-full">
                            <Check className="w-3 h-3" />
                            Pobrany
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-1 bg-gray-100 text-gray-600 text-xs rounded-full">
                            <Server className="w-3 h-3" />
                            SFTP
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right text-gray-600">
                        {formatSize(backup.size)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1">
                          {!isLocalBackup(backup.filename) ? (
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                handleDownloadBackup(backup.filename)
                              }}
                              disabled={!!downloadTaskId}
                              className="p-1.5 text-purple-600 hover:bg-purple-50 rounded disabled:opacity-50"
                              title="Pobierz backup lokalnie"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          ) : (
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                if (confirm(`Czy na pewno chcesz usunąć lokalny plik ${backup.filename}?`)) {
                                  deleteLocalMutation.mutate(backup.filename)
                                }
                              }}
                              disabled={deleteLocalMutation.isPending}
                              className="p-1.5 text-red-600 hover:bg-red-50 rounded disabled:opacity-50"
                              title="Usuń lokalny backup"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Parametry konwersji */}
            <div className="flex items-center gap-6 flex-wrap">
              <div className="flex items-center gap-2">
                <label className="text-sm text-gray-600">Dni w przód:</label>
                <input
                  type="number"
                  min="1"
                  max="90"
                  value={daysAhead}
                  onChange={(e) => setDaysAhead(parseInt(e.target.value) || 14)}
                  className="w-20 px-2 py-1 border rounded text-center"
                />
              </div>

              <button
                onClick={handleConvert}
                disabled={!selectedBackup || isConverting}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {isConverting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                Konwertuj na GTFS
              </button>

              {selectedBackup && !isConverting && (
                <span className="text-sm text-gray-500">
                  Wybrany: {selectedBackup}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Historia zadań */}
      <div className="bg-white rounded-xl shadow-sm">
        <button
          onClick={() => setShowHistory(!showHistory)}
          className="w-full p-6 flex items-center justify-between hover:bg-gray-50"
        >
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <History className="w-5 h-5 text-gray-600" />
            Historia konwersji
          </h2>
          {showHistory ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
        </button>

        {showHistory && tasksData && (
          <div className="px-6 pb-6">
            {tasksData.tasks.length === 0 ? (
              <p className="text-gray-500">Brak historii konwersji</p>
            ) : (
              <div className="space-y-3">
                {tasksData.tasks.map((task: AgcTask) => (
                  <div
                    key={task.task_id}
                    className={`p-4 rounded-lg border ${
                      task.status === 'completed' ? 'border-green-200 bg-green-50' :
                      task.status === 'error' ? 'border-red-200 bg-red-50' :
                      task.status === 'running' ? 'border-blue-200 bg-blue-50' :
                      'border-gray-200 bg-gray-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        {task.status === 'completed' && <Check className="w-4 h-4 text-green-600" />}
                        {task.status === 'error' && <AlertCircle className="w-4 h-4 text-red-600" />}
                        {task.status === 'running' && <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />}
                        <span className="font-mono text-sm">{task.backup_filename}</span>
                      </div>
                      <div className="text-sm text-gray-500">
                        {task.created_at && formatDateTime(task.created_at)}
                      </div>
                    </div>

                    {task.status === 'completed' && (
                      <div className="mt-2 text-sm text-gray-600 flex items-center gap-4">
                        <span>{task.routes_count} linii</span>
                        <span>{task.trips_count?.toLocaleString()} kursów</span>
                        <span>{formatDuration(task.started_at, task.finished_at)}</span>
                      </div>
                    )}

                    {task.status === 'error' && task.error_message && (
                      <div className="mt-2 text-sm text-red-600">{task.error_message}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Harmonogram */}
      <div className="bg-white rounded-xl shadow-sm">
        <button
          onClick={() => setShowSchedule(!showSchedule)}
          className="w-full p-6 flex items-center justify-between hover:bg-gray-50"
        >
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Settings className="w-5 h-5 text-gray-600" />
            Harmonogram automatycznej konwersji
          </h2>
          {showSchedule ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
        </button>

        {showSchedule && scheduleData && (
          <div className="px-6 pb-6 space-y-4">
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scheduleData.enabled}
                  onChange={(e) => scheduleMutation.mutate({ ...scheduleData, enabled: e.target.checked })}
                  className="w-4 h-4 text-blue-600 rounded"
                />
                <span>Włącz automatyczną konwersję</span>
              </label>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div>
                <label className="block text-sm text-gray-600 mb-1">Godzina</label>
                <input
                  type="number"
                  min="0"
                  max="23"
                  value={scheduleData.cron_hour}
                  onChange={(e) => scheduleMutation.mutate({ ...scheduleData, cron_hour: parseInt(e.target.value) || 0 })}
                  className="w-full px-3 py-2 border rounded"
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">Minuta</label>
                <input
                  type="number"
                  min="0"
                  max="59"
                  value={scheduleData.cron_minute}
                  onChange={(e) => scheduleMutation.mutate({ ...scheduleData, cron_minute: parseInt(e.target.value) || 0 })}
                  className="w-full px-3 py-2 border rounded"
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">Dni w przód</label>
                <input
                  type="number"
                  min="1"
                  max="90"
                  value={scheduleData.days_ahead}
                  onChange={(e) => scheduleMutation.mutate({ ...scheduleData, days_ahead: parseInt(e.target.value) || 14 })}
                  className="w-full px-3 py-2 border rounded"
                />
              </div>
            </div>

            <p className="text-sm text-gray-500">
              <Clock className="w-4 h-4 inline mr-1" />
              Konwersja będzie uruchamiana codziennie o {scheduleData.cron_hour.toString().padStart(2, '0')}:{scheduleData.cron_minute.toString().padStart(2, '0')}
              z najnowszym backupem
            </p>
          </div>
        )}
      </div>

      {/* Konfiguracja GTFS */}
      <div className="bg-white rounded-xl shadow-sm">
        <button
          onClick={() => setShowConfig(!showConfig)}
          className="w-full p-6 flex items-center justify-between hover:bg-gray-50"
        >
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <FileText className="w-5 h-5 text-gray-600" />
            Konfiguracja GTFS (gtfs.ini, gtfs_config.xml)
          </h2>
          {showConfig ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
        </button>

        {showConfig && configData && (
          <div className="px-6 pb-6 space-y-4">
            {/* Status plików */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className={`p-4 rounded-lg border ${
                configData.files.gtfs_ini.exists ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50'
              }`}>
                <div className="flex items-center gap-2">
                  {configData.files.gtfs_ini.exists ? (
                    <Check className="w-4 h-4 text-green-600" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-600" />
                  )}
                  <span className="font-medium">gtfs.ini</span>
                </div>
                <p className="text-xs text-gray-500 mt-1">{configData.files.gtfs_ini.path}</p>
              </div>
              <div className={`p-4 rounded-lg border ${
                configData.files.gtfs_config_xml.exists ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50'
              }`}>
                <div className="flex items-center gap-2">
                  {configData.files.gtfs_config_xml.exists ? (
                    <Check className="w-4 h-4 text-green-600" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-600" />
                  )}
                  <span className="font-medium">gtfs_config.xml</span>
                </div>
                <p className="text-xs text-gray-500 mt-1">{configData.files.gtfs_config_xml.path}</p>
              </div>
            </div>

            {/* Dane agencji */}
            <div className="border rounded-lg p-4">
              <h3 className="font-medium mb-3 flex items-center gap-2">
                <Server className="w-4 h-4 text-blue-600" />
                Dane przewoźnika (agency.txt)
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                <div>
                  <span className="text-gray-500">Nazwa:</span>
                  <p className="font-medium">{configData.agency.name}</p>
                </div>
                <div>
                  <span className="text-gray-500">URL:</span>
                  <p className="font-medium text-blue-600">{configData.agency.url}</p>
                </div>
                <div>
                  <span className="text-gray-500">Telefon:</span>
                  <p className="font-medium">{configData.agency.phone || '-'}</p>
                </div>
              </div>
            </div>

            {/* Mapowanie linii */}
            <div className="border rounded-lg p-4">
              <h3 className="font-medium mb-3 flex items-center gap-2">
                <Link className="w-4 h-4 text-purple-600" />
                Mapowanie linii [LINIE]
              </h3>
              {configData.line_mapping.enabled ? (
                <>
                  <p className="text-sm text-green-600 mb-2">
                    <Check className="w-4 h-4 inline mr-1" />
                    Załadowano {configData.line_mapping.count} mapowań
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(configData.line_mapping.sample).map(([name, id]) => (
                      <span key={name} className="px-2 py-1 bg-gray-100 rounded text-xs">
                        {name} → {id}
                      </span>
                    ))}
                    {configData.line_mapping.count > 10 && (
                      <span className="px-2 py-1 bg-gray-200 rounded text-xs">
                        +{configData.line_mapping.count - 10} więcej...
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-sm text-gray-500">
                  Brak mapowania linii - używane będą ID z bazy AGC
                </p>
              )}
            </div>

            {/* Domyślne ustawienia */}
            <div className="border rounded-lg p-4">
              <h3 className="font-medium mb-3">Domyślne ustawienia</h3>
              <div className="text-sm">
                <span className="text-gray-500">Dni do eksportu:</span>
                <span className="ml-2 font-medium">{configData.defaults.days_to_export}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
