import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Download, Layers, Upload, RefreshCw, Check, AlertCircle, Loader2, FileArchive, Trash2, Database, Globe, Server, Send } from 'lucide-react'
import { filesApi, gtfsApi, DownloadFileRequest } from '../services/api'
import { useTaskContext } from '../contexts/TaskContext'

type SourceType = 'web' | 'sftp'

export default function FilesPage() {
  const queryClient = useQueryClient()
  const { downloadTaskId, setDownloadTaskId, downloadStatus } = useTaskContext()
  const [selectedFiles, setSelectedFiles] = useState<string[]>([])
  const [activeSource, setActiveSource] = useState<SourceType>('web')

  // Queries
  const { data: availableFiles, isLoading: loadingAvailable, refetch: refetchAvailable } = useQuery({
    queryKey: ['availableFiles'],
    queryFn: () => filesApi.getAvailable().then(r => r.data)
  })

  const { data: localFiles, refetch: refetchLocal } = useQuery({
    queryKey: ['localFiles'],
    queryFn: () => filesApi.getLocal().then(r => r.data)
  })

  const { data: mergedFiles, refetch: refetchMerged } = useQuery({
    queryKey: ['mergedFiles'],
    queryFn: () => filesApi.getMerged().then(r => r.data)
  })

  const { data: feedInfo, refetch: refetchFeedInfo } = useQuery({
    queryKey: ['feedInfo'],
    queryFn: () => gtfsApi.getFeedInfo().then(r => r.data)
  })

  const { data: stats, refetch: refetchStats } = useQuery({
    queryKey: ['stats'],
    queryFn: () => gtfsApi.getStats().then(r => r.data)
  })

  // Mutations
  const downloadMutation = useMutation({
    mutationFn: (files: string[]) => filesApi.download(files),
    onSuccess: (data) => {
      setDownloadTaskId(data.data.task_id)
    }
  })

  const downloadV2Mutation = useMutation({
    mutationFn: (files: DownloadFileRequest[]) => filesApi.downloadV2(files),
    onSuccess: (data) => {
      setDownloadTaskId(data.data.task_id)
    }
  })

  const mergeMutation = useMutation({
    mutationFn: (files: string[]) => filesApi.merge(files),
    onSuccess: (data) => {
      setDownloadTaskId(data.data.task_id)
    }
  })

  const loadMutation = useMutation({
    mutationFn: ({ filename, replacePrimary }: { filename: string; replacePrimary: boolean }) =>
      filesApi.load(filename, replacePrimary),
    onSuccess: (data) => {
      setDownloadTaskId(data.data.task_id)
    }
  })

  const deleteLocalMutation = useMutation({
    mutationFn: (filename: string) => filesApi.deleteLocal(filename),
    onSuccess: () => {
      refetchLocal()
      refetchAvailable()
    }
  })

  const deleteMergedMutation = useMutation({
    mutationFn: (filename: string) => filesApi.deleteMerged(filename),
    onSuccess: () => {
      refetchMerged()
    }
  })

  const uploadToSftpMutation = useMutation({
    mutationFn: (filename: string) => filesApi.uploadToSftp(filename, 'merged'),
    onSuccess: (data) => {
      setDownloadTaskId(data.data.task_id)
    }
  })

  const clearDatabaseMutation = useMutation({
    mutationFn: () => filesApi.clearDatabase(),
    onSuccess: (data) => {
      // Nowy API zwraca task_id - używamy mechanizmu pollowania
      if (data.data.task_id) {
        setActiveTask(data.data.task_id)
        setTaskStatus({ status: 'running', message: 'Czyszczenie bazy danych...', progress: 0 })
      } else {
        // Stary API - bezpośredni sukces
        refetchFeedInfo()
        refetchStats()
        setTaskStatus({ status: 'completed', message: 'Baza danych została wyczyszczona' })
      }
    },
    onError: (error: any) => {
      setTaskStatus({ status: 'error', error: error?.response?.data?.detail || 'Błąd podczas czyszczenia bazy' })
    }
  })

  const toggleFileSelection = (filename: string) => {
    setSelectedFiles(prev =>
      prev.includes(filename)
        ? prev.filter(f => f !== filename)
        : [...prev, filename]
    )
  }

  const localFileNames = new Set(localFiles?.map(f => f.filename) || [])

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  const formatDateTime = (dateStr: string) => {
    if (!dateStr) return ''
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

  return (
    <div className="space-y-6">
      {/* Task Status */}
      {downloadStatus && (
        <div className={`p-4 rounded-lg ${
          downloadStatus.status === 'running' ? 'bg-blue-50 text-blue-700' :
          downloadStatus.status === 'completed' ? 'bg-green-50 text-green-700' :
          'bg-red-50 text-red-700'
        }`}>
          <div className="flex items-center gap-3">
            {downloadStatus.status === 'running' && <Loader2 className="w-5 h-5 animate-spin" />}
            {downloadStatus.status === 'completed' && <Check className="w-5 h-5" />}
            {downloadStatus.status === 'error' && <AlertCircle className="w-5 h-5" />}
            <span className="flex-1">{downloadStatus.message || downloadStatus.error || 'Zakończono'}</span>
            {downloadStatus.progress !== undefined && downloadStatus.total !== undefined && downloadStatus.status === 'running' && (
              <span className="text-sm font-medium">{downloadStatus.progress}%</span>
            )}
          </div>
          {downloadStatus.progress !== undefined && downloadStatus.total !== undefined && downloadStatus.status === 'running' && (
            <div className="mt-2 w-full bg-blue-200 rounded-full h-2.5">
              <div
                className="bg-blue-600 h-2.5 rounded-full transition-all duration-300"
                style={{ width: `${downloadStatus.progress}%` }}
              />
            </div>
          )}
          {downloadStatus.stats && (
            <p className="text-sm mt-2">
              Załadowano: {Object.entries(downloadStatus.stats).map(([k, v]) => `${k}: ${(v as number).toLocaleString()}`).join(', ')}
            </p>
          )}
        </div>
      )}

      {/* Database Status */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Database className="w-5 h-5 text-indigo-600" />
            Stan bazy danych
          </h2>
          {(stats?.routes || 0) > 0 && (
            <button
              onClick={() => {
                if (confirm('Czy na pewno chcesz usunąć wszystkie dane z bazy?\n\nTa operacja może potrwać kilka minut.')) {
                  clearDatabaseMutation.mutate()
                }
              }}
              disabled={clearDatabaseMutation.isPending || !!downloadTaskId}
              className="px-3 py-1 bg-red-600 text-white text-sm rounded-lg hover:bg-red-700 disabled:opacity-50 flex items-center gap-2"
            >
              {clearDatabaseMutation.isPending || (downloadTaskId && downloadStatus?.message?.includes('Czyszczenie')) ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4" />
              )}
              Wyczyść bazę
            </button>
          )}
        </div>

        {feedInfo ? (
          <div className="space-y-2">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div className="bg-gray-50 p-3 rounded-lg">
                <p className="text-gray-500">Linie</p>
                <p className="text-xl font-semibold">{stats?.routes || 0}</p>
              </div>
              <div className="bg-gray-50 p-3 rounded-lg">
                <p className="text-gray-500">Przystanki</p>
                <p className="text-xl font-semibold">{stats?.stops || 0}</p>
              </div>
              <div className="bg-gray-50 p-3 rounded-lg">
                <p className="text-gray-500">Kursy</p>
                <p className="text-xl font-semibold">{stats?.trips || 0}</p>
              </div>
              <div className="bg-gray-50 p-3 rounded-lg">
                <p className="text-gray-500">Odjazdy</p>
                <p className="text-xl font-semibold">{stats?.stop_times || 0}</p>
              </div>
            </div>
            <p className="text-xs text-gray-500 mt-2">
              Wersja: {feedInfo.version} | Ważny od: {feedInfo.start_date} do: {feedInfo.end_date}
            </p>
          </div>
        ) : (
          <p className="text-gray-500 text-center py-4">Brak załadowanych danych</p>
        )}
      </div>

      {/* Available Files */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Download className="w-5 h-5 text-blue-600" />
            Dostępne pliki
          </h2>
          <button
            onClick={() => refetchAvailable()}
            className="p-2 hover:bg-gray-100 rounded-lg"
            title="Odśwież"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        {/* Source Tabs */}
        <div className="flex gap-2 mb-4">
          <button
            onClick={() => setActiveSource('web')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              activeSource === 'web'
                ? 'bg-blue-100 text-blue-700'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            <Globe className="w-4 h-4" />
            Strona WWW
            {availableFiles?.web && availableFiles.web.length > 0 && (
              <span className="bg-blue-600 text-white text-xs px-2 py-0.5 rounded-full">
                {availableFiles.web.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveSource('sftp')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              activeSource === 'sftp'
                ? 'bg-blue-100 text-blue-700'
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            <Server className="w-4 h-4" />
            SFTP
            {availableFiles?.sftp && availableFiles.sftp.length > 0 && (
              <span className="bg-blue-600 text-white text-xs px-2 py-0.5 rounded-full">
                {availableFiles.sftp.length}
              </span>
            )}
          </button>
        </div>

        {loadingAvailable ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
          </div>
        ) : (
          <div className="space-y-2">
            {activeSource === 'web' && (
              <>
                {availableFiles?.web.map(file => (
                  <div
                    key={file.filename}
                    className={`flex items-center justify-between p-3 rounded-lg border ${
                      localFileNames.has(file.filename)
                        ? 'bg-green-50 border-green-200'
                        : 'bg-gray-50 border-gray-200'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <FileArchive className="w-5 h-5 text-gray-400" />
                      <div>
                        <p className="font-medium text-sm">{file.filename}</p>
                        <p className="text-xs text-gray-500">
                          Data: {file.date} | Wersja: {file.version}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {localFileNames.has(file.filename) ? (
                        <span className="text-green-600 text-sm flex items-center gap-1">
                          <Check className="w-4 h-4" /> Pobrano
                        </span>
                      ) : (
                        <button
                          onClick={() => downloadV2Mutation.mutate([{
                            url: file.url,
                            filename: file.filename,
                            source: 'web'
                          }])}
                          disabled={downloadV2Mutation.isPending}
                          className="px-3 py-1 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50"
                        >
                          Pobierz
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {(!availableFiles?.web || availableFiles.web.length === 0) && (
                  <p className="text-gray-500 text-center py-4">Brak dostępnych plików</p>
                )}
              </>
            )}

            {activeSource === 'sftp' && (
              <>
                {availableFiles?.sftp && availableFiles.sftp.length > 0 ? (
                  availableFiles.sftp.map(file => (
                    <div
                      key={file.filename}
                      className={`flex items-center justify-between p-3 rounded-lg border ${
                        localFileNames.has(file.filename)
                          ? 'bg-green-50 border-green-200'
                          : 'bg-gray-50 border-gray-200'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <FileArchive className="w-5 h-5 text-gray-400" />
                        <div>
                          <p className="font-medium text-sm">{file.filename}</p>
                          <p className="text-xs text-gray-500">
                            {file.date && `Data: ${file.date} | `}Wersja: {file.version}
                            {file.size && ` | ${(file.size / 1024 / 1024).toFixed(1)} MB`}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {localFileNames.has(file.filename) ? (
                          <span className="text-green-600 text-sm flex items-center gap-1">
                            <Check className="w-4 h-4" /> Pobrano
                          </span>
                        ) : (
                          <button
                            onClick={() => downloadV2Mutation.mutate([{
                              filename: file.filename,
                              source: 'sftp'
                            }])}
                            disabled={downloadV2Mutation.isPending}
                            className="px-3 py-1 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50"
                          >
                            Pobierz
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="text-center py-8">
                    <Server className="w-12 h-12 text-gray-300 mx-auto mb-3" />
                    <p className="text-gray-500">
                      {availableFiles?.sftp === undefined
                        ? 'SFTP nie jest skonfigurowane'
                        : 'Brak plików na serwerze SFTP'}
                    </p>
                    <a
                      href="/settings"
                      className="text-blue-600 hover:text-blue-700 text-sm mt-2 inline-block"
                    >
                      Skonfiguruj połączenie SFTP
                    </a>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Local Files */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Layers className="w-5 h-5 text-green-600" />
            Pobrane pliki
          </h2>
          <div className="flex items-center gap-3">
            {localFiles && localFiles.length > 0 && (
              <label className="flex items-center gap-2 cursor-pointer text-sm text-gray-600 hover:text-gray-800">
                <input
                  type="checkbox"
                  checked={localFiles.length > 0 && selectedFiles.length === localFiles.length}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedFiles(localFiles.map(f => f.filename))
                    } else {
                      setSelectedFiles([])
                    }
                  }}
                  className="w-4 h-4 text-blue-600 rounded"
                />
                Zaznacz wszystkie
              </label>
            )}
            {selectedFiles.length > 0 && (
              <button
                onClick={() => mergeMutation.mutate(selectedFiles)}
                disabled={mergeMutation.isPending}
                className="px-4 py-2 bg-green-600 text-white text-sm rounded-lg hover:bg-green-700 disabled:opacity-50 flex items-center gap-2"
              >
                <Layers className="w-4 h-4" />
                Połącz wybrane ({selectedFiles.length})
              </button>
            )}
          </div>
        </div>

        <div className="space-y-2">
          {localFiles?.map(file => (
            <div
              key={file.filename}
              className={`flex items-center justify-between p-3 rounded-lg border transition-colors ${
                selectedFiles.includes(file.filename)
                  ? 'bg-blue-50 border-blue-300'
                  : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
              }`}
            >
              <div
                className="flex items-center gap-3 flex-1 cursor-pointer"
                onClick={() => toggleFileSelection(file.filename)}
              >
                <input
                  type="checkbox"
                  checked={selectedFiles.includes(file.filename)}
                  onChange={() => {}}
                  className="w-4 h-4 text-blue-600"
                />
                <FileArchive className="w-5 h-5 text-gray-400" />
                <div>
                  <p className="font-medium text-sm">{file.filename}</p>
                  <p className="text-xs text-gray-500">
                    Rozmiar: {formatSize(file.size || 0)} | Wersja: {file.version}
                  </p>
                </div>
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  if (confirm(`Czy na pewno chcesz usunąć plik ${file.filename}?`)) {
                    deleteLocalMutation.mutate(file.filename)
                  }
                }}
                disabled={deleteLocalMutation.isPending}
                className="p-2 text-red-600 hover:bg-red-50 rounded-lg"
                title="Usuń plik"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}

          {(!localFiles || localFiles.length === 0) && (
            <p className="text-gray-500 text-center py-4">Brak pobranych plików</p>
          )}
        </div>
      </div>

      {/* Merged Files */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <h2 className="text-lg font-semibold flex items-center gap-2 mb-4">
          <Upload className="w-5 h-5 text-purple-600" />
          Połączone pliki
        </h2>

        <div className="space-y-2">
          {mergedFiles?.map(file => (
            <div
              key={file.filename}
              className="flex items-center justify-between p-3 rounded-lg bg-gray-50 border border-gray-200"
            >
              <div className="flex items-center gap-3">
                <FileArchive className="w-5 h-5 text-purple-400" />
                <div>
                  <p className="font-medium text-sm">{file.filename}</p>
                  <p className="text-xs text-gray-500">
                    Rozmiar: {formatSize(file.size || 0)} | Utworzono: {formatDateTime(file.created_at || '')}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`/api/files/download/${file.filename}`}
                  className="px-3 py-1 bg-gray-200 text-gray-700 text-sm rounded-lg hover:bg-gray-300"
                >
                  Pobierz
                </a>
                <button
                  onClick={() => loadMutation.mutate({ filename: file.filename, replacePrimary: true })}
                  disabled={loadMutation.isPending}
                  className="px-3 py-1 bg-purple-600 text-white text-sm rounded-lg hover:bg-purple-700 disabled:opacity-50"
                  title="Zastąpi główny dataset"
                >
                  Załaduj (zastąp)
                </button>
                <button
                  onClick={() => loadMutation.mutate({ filename: file.filename, replacePrimary: false })}
                  disabled={loadMutation.isPending}
                  className="px-3 py-1 bg-green-600 text-white text-sm rounded-lg hover:bg-green-700 disabled:opacity-50"
                  title="Dodaj jako nowy dataset do porównania"
                >
                  Dodaj dataset
                </button>
                <button
                  onClick={() => uploadToSftpMutation.mutate(file.filename)}
                  disabled={uploadToSftpMutation.isPending || !!downloadTaskId}
                  className="px-3 py-1 bg-orange-600 text-white text-sm rounded-lg hover:bg-orange-700 disabled:opacity-50 flex items-center gap-1"
                  title="Wyślij na serwer SFTP (z ustawień)"
                >
                  <Send className="w-3 h-3" />
                  FTP
                </button>
                <button
                  onClick={() => {
                    if (confirm(`Czy na pewno chcesz usunąć plik ${file.filename}?`)) {
                      deleteMergedMutation.mutate(file.filename)
                    }
                  }}
                  disabled={deleteMergedMutation.isPending}
                  className="p-2 text-red-600 hover:bg-red-50 rounded-lg"
                  title="Usuń plik"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}

          {(!mergedFiles || mergedFiles.length === 0) && (
            <p className="text-gray-500 text-center py-4">Brak połączonych plików</p>
          )}
        </div>
      </div>
    </div>
  )
}
