import { useState, useEffect } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Settings, Server, Save, TestTube, Check, AlertCircle, Loader2, Eye, EyeOff } from 'lucide-react'
import { settingsApi, SftpConfig } from '../services/api'

export default function SettingsPage() {
  const [config, setConfig] = useState<SftpConfig>({
    host: '',
    port: 22,
    username: '',
    password: '',
    path: '/',
    enabled: false,
    days_limit: 30
  })
  const [showPassword, setShowPassword] = useState(false)
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null)

  const { data: savedConfig, isLoading } = useQuery({
    queryKey: ['sftpConfig'],
    queryFn: () => settingsApi.getSftp().then(r => r.data)
  })

  useEffect(() => {
    if (savedConfig) {
      setConfig({
        ...savedConfig,
        password: '' // Hasło nie jest zwracane z serwera
      })
    }
  }, [savedConfig])

  const saveMutation = useMutation({
    mutationFn: (cfg: SftpConfig) => settingsApi.saveSftp(cfg),
    onSuccess: () => {
      setTestResult({ success: true, message: 'Konfiguracja zapisana' })
    },
    onError: (error: any) => {
      setTestResult({ success: false, message: error?.response?.data?.detail || 'Błąd zapisu' })
    }
  })

  const testMutation = useMutation({
    mutationFn: (cfg: SftpConfig) => settingsApi.testSftp(cfg),
    onSuccess: (response) => {
      setTestResult({ success: true, message: response.data.message })
    },
    onError: (error: any) => {
      setTestResult({ success: false, message: error?.response?.data?.detail || 'Błąd połączenia' })
    }
  })

  const handleSave = () => {
    saveMutation.mutate(config)
  }

  const handleTest = () => {
    setTestResult(null)
    testMutation.mutate(config)
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-8 h-8 animate-spin text-gray-400" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl shadow-sm p-6">
        <h2 className="text-lg font-semibold flex items-center gap-2 mb-6">
          <Settings className="w-5 h-5 text-gray-600" />
          Ustawienia
        </h2>

        {/* SFTP Configuration */}
        <div className="border rounded-lg p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-medium flex items-center gap-2">
              <Server className="w-5 h-5 text-blue-600" />
              Połączenie SFTP
            </h3>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
                className="w-4 h-4 text-blue-600 rounded"
              />
              <span className="text-sm text-gray-600">Włączone</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Host
              </label>
              <input
                type="text"
                value={config.host}
                onChange={(e) => setConfig({ ...config, host: e.target.value })}
                placeholder="sftp.example.com"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Port
              </label>
              <input
                type="number"
                value={config.port}
                onChange={(e) => setConfig({ ...config, port: parseInt(e.target.value) || 22 })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Nazwa użytkownika
              </label>
              <input
                type="text"
                value={config.username}
                onChange={(e) => setConfig({ ...config, username: e.target.value })}
                placeholder="username"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Hasło
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={config.password}
                  onChange={(e) => setConfig({ ...config, password: e.target.value })}
                  placeholder={savedConfig?.password_set ? '••••••••' : 'Wprowadź hasło'}
                  className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
              {savedConfig?.password_set && !config.password && (
                <p className="text-xs text-gray-500 mt-1">Pozostaw puste, aby zachować istniejące hasło</p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Ścieżka do plików
              </label>
              <input
                type="text"
                value={config.path}
                onChange={(e) => setConfig({ ...config, path: e.target.value })}
                placeholder="/gtfs"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Pliki z ostatnich dni
              </label>
              <input
                type="number"
                min="1"
                max="365"
                value={config.days_limit}
                onChange={(e) => setConfig({ ...config, days_limit: parseInt(e.target.value) || 30 })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
              <p className="text-xs text-gray-500 mt-1">Wyświetlaj tylko pliki zmodyfikowane w tym okresie</p>
            </div>
          </div>

          {/* Test Result */}
          {testResult && (
            <div className={`mt-4 p-3 rounded-lg flex items-center gap-2 ${
              testResult.success ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
            }`}>
              {testResult.success ? <Check className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
              <span>{testResult.message}</span>
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-3 mt-6">
            <button
              onClick={handleTest}
              disabled={testMutation.isPending || !config.host}
              className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 disabled:opacity-50 flex items-center gap-2"
            >
              {testMutation.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <TestTube className="w-4 h-4" />
              )}
              Testuj połączenie
            </button>

            <button
              onClick={handleSave}
              disabled={saveMutation.isPending}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
            >
              {saveMutation.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              Zapisz
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
