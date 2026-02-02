import { useState, useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Settings, Server, Save, TestTube, Check, AlertCircle, Loader2, Eye, EyeOff, Database, FileArchive, Upload, Download, Package, Lock, Unlock, Key } from 'lucide-react'
import { settingsApi, SftpConfig, SftpOutputConfig } from '../services/api'

export default function SettingsPage() {
  const queryClient = useQueryClient()
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [loginPassword, setLoginPassword] = useState('')
  const [loginError, setLoginError] = useState('')
  const [isLoggingIn, setIsLoggingIn] = useState(false)

  // Sprawdź czy hasło jest ustawione
  const { data: authStatus, isLoading: authLoading } = useQuery({
    queryKey: ['settingsAuthStatus'],
    queryFn: () => settingsApi.getAuthStatus().then(r => r.data)
  })

  // Jeśli brak hasła - automatycznie zaloguj
  useEffect(() => {
    if (authStatus && !authStatus.has_password) {
      setIsAuthenticated(true)
    }
  }, [authStatus])

  const handleLogin = async () => {
    setIsLoggingIn(true)
    setLoginError('')
    try {
      await settingsApi.verifyPassword(loginPassword)
      setIsAuthenticated(true)
      setLoginPassword('')
    } catch (error: any) {
      setLoginError(error?.response?.data?.detail || 'Nieprawidłowe hasło')
    } finally {
      setIsLoggingIn(false)
    }
  }

  // Ekran ładowania
  if (authLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-8 h-8 animate-spin text-gray-400" />
      </div>
    )
  }

  // Ekran logowania
  if (!isAuthenticated && authStatus?.has_password) {
    return (
      <div className="max-w-md mx-auto mt-12">
        <div className="bg-white rounded-xl shadow-sm p-8">
          <div className="text-center mb-6">
            <Lock className="w-12 h-12 text-blue-600 mx-auto mb-4" />
            <h2 className="text-xl font-semibold">Dostęp do ustawień</h2>
            <p className="text-gray-500 mt-2">Wprowadź hasło, aby uzyskać dostęp do ustawień</p>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Hasło</label>
              <input
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleLogin()}
                placeholder="Wprowadź hasło"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                autoFocus
              />
            </div>

            {loginError && (
              <div className="p-3 bg-red-50 text-red-700 rounded-lg flex items-center gap-2">
                <AlertCircle className="w-5 h-5" />
                <span>{loginError}</span>
              </div>
            )}

            <button
              onClick={handleLogin}
              disabled={isLoggingIn || !loginPassword}
              className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {isLoggingIn ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
              Zaloguj
            </button>
          </div>
        </div>
      </div>
    )
  }

  return <SettingsContent hasPassword={authStatus?.has_password || false} />
}

function SettingsContent({ hasPassword }: { hasPassword: boolean }) {
  const queryClient = useQueryClient()

  // SFTP dla plików GTFS (ZIP)
  const [gtfsConfig, setGtfsConfig] = useState<SftpConfig>({
    host: '',
    port: 22,
    username: '',
    password: '',
    path: '/',
    enabled: false,
    days_limit: 30
  })
  const [showGtfsPassword, setShowGtfsPassword] = useState(false)
  const [gtfsTestResult, setGtfsTestResult] = useState<{ success: boolean; message: string } | null>(null)

  // SFTP dla plików AGC (BAK)
  const [agcConfig, setAgcConfig] = useState<SftpConfig>({
    host: '',
    port: 22,
    username: '',
    password: '',
    path: '/agc/BAK',
    enabled: false,
    days_limit: 30
  })
  const [showAgcPassword, setShowAgcPassword] = useState(false)
  const [agcTestResult, setAgcTestResult] = useState<{ success: boolean; message: string } | null>(null)

  // SFTP dla plików wynikowych (upload)
  const [outputConfig, setOutputConfig] = useState<SftpOutputConfig>({
    host: '',
    port: 22,
    username: '',
    password: '',
    path: '/gtfs/output',
    enabled: false,
    upload_merged: true,
    upload_agc: true
  })
  const [showOutputPassword, setShowOutputPassword] = useState(false)
  const [outputTestResult, setOutputTestResult] = useState<{ success: boolean; message: string } | null>(null)

  // Query dla GTFS SFTP
  const { data: savedGtfsConfig, isLoading: gtfsLoading } = useQuery({
    queryKey: ['sftpConfig'],
    queryFn: () => settingsApi.getSftp().then(r => r.data)
  })

  // Query dla AGC SFTP
  const { data: savedAgcConfig, isLoading: agcLoading } = useQuery({
    queryKey: ['sftpAgcConfig'],
    queryFn: () => settingsApi.getSftpAgc().then(r => r.data)
  })

  // Query dla Output SFTP
  const { data: savedOutputConfig, isLoading: outputLoading } = useQuery({
    queryKey: ['sftpOutputConfig'],
    queryFn: () => settingsApi.getSftpOutput().then(r => r.data)
  })

  useEffect(() => {
    if (savedGtfsConfig) {
      setGtfsConfig({ ...savedGtfsConfig, password: '' })
    }
  }, [savedGtfsConfig])

  useEffect(() => {
    if (savedAgcConfig) {
      setAgcConfig({ ...savedAgcConfig, password: '' })
    }
  }, [savedAgcConfig])

  useEffect(() => {
    if (savedOutputConfig) {
      setOutputConfig({ ...savedOutputConfig, password: '' })
    }
  }, [savedOutputConfig])

  // Mutacje dla GTFS
  const saveGtfsMutation = useMutation({
    mutationFn: (cfg: SftpConfig) => settingsApi.saveSftp(cfg),
    onSuccess: () => {
      setGtfsTestResult({ success: true, message: 'Konfiguracja zapisana' })
      queryClient.invalidateQueries({ queryKey: ['sftpConfig'] })
    },
    onError: (error: any) => setGtfsTestResult({ success: false, message: error?.response?.data?.detail || 'Błąd zapisu' })
  })

  const testGtfsMutation = useMutation({
    mutationFn: (cfg: SftpConfig) => settingsApi.testSftp(cfg),
    onSuccess: (response) => setGtfsTestResult({ success: true, message: response.data.message }),
    onError: (error: any) => setGtfsTestResult({ success: false, message: error?.response?.data?.detail || 'Błąd połączenia' })
  })

  // Mutacje dla AGC
  const saveAgcMutation = useMutation({
    mutationFn: (cfg: SftpConfig) => settingsApi.saveSftpAgc(cfg),
    onSuccess: () => {
      setAgcTestResult({ success: true, message: 'Konfiguracja zapisana' })
      queryClient.invalidateQueries({ queryKey: ['sftpAgcConfig'] })
    },
    onError: (error: any) => setAgcTestResult({ success: false, message: error?.response?.data?.detail || 'Błąd zapisu' })
  })

  const testAgcMutation = useMutation({
    mutationFn: (cfg: SftpConfig) => settingsApi.testSftpAgc(cfg),
    onSuccess: (response) => setAgcTestResult({ success: true, message: response.data.message }),
    onError: (error: any) => setAgcTestResult({ success: false, message: error?.response?.data?.detail || 'Błąd połączenia' })
  })

  // Mutacje dla Output
  const saveOutputMutation = useMutation({
    mutationFn: (cfg: SftpOutputConfig) => settingsApi.saveSftpOutput(cfg),
    onSuccess: () => {
      setOutputTestResult({ success: true, message: 'Konfiguracja zapisana' })
      queryClient.invalidateQueries({ queryKey: ['sftpOutputConfig'] })
    },
    onError: (error: any) => setOutputTestResult({ success: false, message: error?.response?.data?.detail || 'Błąd zapisu' })
  })

  const testOutputMutation = useMutation({
    mutationFn: (cfg: SftpOutputConfig) => settingsApi.testSftpOutput(cfg),
    onSuccess: (response) => setOutputTestResult({ success: true, message: response.data.message }),
    onError: (error: any) => setOutputTestResult({ success: false, message: error?.response?.data?.detail || 'Błąd połączenia' })
  })

  if (gtfsLoading || agcLoading || outputLoading) {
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

        {/* SFTP dla plików GTFS (ZIP) */}
        <div className="border rounded-lg p-6 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-medium flex items-center gap-2">
              <FileArchive className="w-5 h-5 text-green-600" />
              SFTP - Pliki GTFS (ZIP)
            </h3>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={gtfsConfig.enabled}
                onChange={(e) => setGtfsConfig({ ...gtfsConfig, enabled: e.target.checked })}
                className="w-4 h-4 text-blue-600 rounded"
              />
              <span className="text-sm text-gray-600">Włączone</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Host</label>
              <input
                type="text"
                value={gtfsConfig.host}
                onChange={(e) => setGtfsConfig({ ...gtfsConfig, host: e.target.value })}
                placeholder="sftp.example.com"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Port</label>
              <input
                type="number"
                value={gtfsConfig.port}
                onChange={(e) => setGtfsConfig({ ...gtfsConfig, port: parseInt(e.target.value) || 22 })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Użytkownik</label>
              <input
                type="text"
                value={gtfsConfig.username}
                onChange={(e) => setGtfsConfig({ ...gtfsConfig, username: e.target.value })}
                placeholder="username"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Hasło</label>
              <div className="relative">
                <input
                  type={showGtfsPassword ? 'text' : 'password'}
                  value={gtfsConfig.password}
                  onChange={(e) => setGtfsConfig({ ...gtfsConfig, password: e.target.value })}
                  placeholder={savedGtfsConfig?.password_set ? '••••••••' : 'Wprowadź hasło'}
                  className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowGtfsPassword(!showGtfsPassword)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  {showGtfsPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
              {savedGtfsConfig?.password_set && !gtfsConfig.password && (
                <p className="text-xs text-gray-500 mt-1">Pozostaw puste, aby zachować istniejące hasło</p>
              )}
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Ścieżka do plików</label>
              <input
                type="text"
                value={gtfsConfig.path}
                onChange={(e) => setGtfsConfig({ ...gtfsConfig, path: e.target.value })}
                placeholder="/gtfs"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Pliki z ostatnich dni</label>
              <input
                type="number"
                min="1"
                max="365"
                value={gtfsConfig.days_limit}
                onChange={(e) => setGtfsConfig({ ...gtfsConfig, days_limit: parseInt(e.target.value) || 30 })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
          </div>

          {gtfsTestResult && (
            <div className={`mt-4 p-3 rounded-lg flex items-center gap-2 ${
              gtfsTestResult.success ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
            }`}>
              {gtfsTestResult.success ? <Check className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
              <span>{gtfsTestResult.message}</span>
            </div>
          )}

          <div className="flex gap-3 mt-6">
            <button
              onClick={() => { setGtfsTestResult(null); testGtfsMutation.mutate(gtfsConfig) }}
              disabled={testGtfsMutation.isPending || !gtfsConfig.host}
              className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 disabled:opacity-50 flex items-center gap-2"
            >
              {testGtfsMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <TestTube className="w-4 h-4" />}
              Testuj połączenie
            </button>
            <button
              onClick={() => saveGtfsMutation.mutate(gtfsConfig)}
              disabled={saveGtfsMutation.isPending}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
            >
              {saveGtfsMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Zapisz
            </button>
          </div>
        </div>

        {/* SFTP dla plików AGC (BAK) */}
        <div className="border rounded-lg p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-medium flex items-center gap-2">
              <Database className="w-5 h-5 text-purple-600" />
              SFTP - Pliki AGC (BAK)
            </h3>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={agcConfig.enabled}
                onChange={(e) => setAgcConfig({ ...agcConfig, enabled: e.target.checked })}
                className="w-4 h-4 text-blue-600 rounded"
              />
              <span className="text-sm text-gray-600">Włączone</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Host</label>
              <input
                type="text"
                value={agcConfig.host}
                onChange={(e) => setAgcConfig({ ...agcConfig, host: e.target.value })}
                placeholder="sftp.example.com"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Port</label>
              <input
                type="number"
                value={agcConfig.port}
                onChange={(e) => setAgcConfig({ ...agcConfig, port: parseInt(e.target.value) || 22 })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Użytkownik</label>
              <input
                type="text"
                value={agcConfig.username}
                onChange={(e) => setAgcConfig({ ...agcConfig, username: e.target.value })}
                placeholder="username"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Hasło</label>
              <div className="relative">
                <input
                  type={showAgcPassword ? 'text' : 'password'}
                  value={agcConfig.password}
                  onChange={(e) => setAgcConfig({ ...agcConfig, password: e.target.value })}
                  placeholder={savedAgcConfig?.password_set ? '••••••••' : 'Wprowadź hasło'}
                  className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowAgcPassword(!showAgcPassword)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  {showAgcPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
              {savedAgcConfig?.password_set && !agcConfig.password && (
                <p className="text-xs text-gray-500 mt-1">Pozostaw puste, aby zachować istniejące hasło</p>
              )}
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Ścieżka do plików BAK</label>
              <input
                type="text"
                value={agcConfig.path}
                onChange={(e) => setAgcConfig({ ...agcConfig, path: e.target.value })}
                placeholder="/agc/BAK"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Pliki z ostatnich dni</label>
              <input
                type="number"
                min="1"
                max="365"
                value={agcConfig.days_limit}
                onChange={(e) => setAgcConfig({ ...agcConfig, days_limit: parseInt(e.target.value) || 30 })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
          </div>

          {agcTestResult && (
            <div className={`mt-4 p-3 rounded-lg flex items-center gap-2 ${
              agcTestResult.success ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
            }`}>
              {agcTestResult.success ? <Check className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
              <span>{agcTestResult.message}</span>
            </div>
          )}

          <div className="flex gap-3 mt-6">
            <button
              onClick={() => { setAgcTestResult(null); testAgcMutation.mutate(agcConfig) }}
              disabled={testAgcMutation.isPending || !agcConfig.host}
              className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 disabled:opacity-50 flex items-center gap-2"
            >
              {testAgcMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <TestTube className="w-4 h-4" />}
              Testuj połączenie
            </button>
            <button
              onClick={() => saveAgcMutation.mutate(agcConfig)}
              disabled={saveAgcMutation.isPending}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
            >
              {saveAgcMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Zapisz
            </button>
          </div>
        </div>

        {/* SFTP dla plików wynikowych (upload) */}
        <div className="border rounded-lg p-6 mt-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-medium flex items-center gap-2">
              <Upload className="w-5 h-5 text-orange-600" />
              SFTP - Upload plików wynikowych
            </h3>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={outputConfig.enabled}
                onChange={(e) => setOutputConfig({ ...outputConfig, enabled: e.target.checked })}
                className="w-4 h-4 text-blue-600 rounded"
              />
              <span className="text-sm text-gray-600">Włączone</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Host</label>
              <input
                type="text"
                value={outputConfig.host}
                onChange={(e) => setOutputConfig({ ...outputConfig, host: e.target.value })}
                placeholder="sftp.example.com"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Port</label>
              <input
                type="number"
                value={outputConfig.port}
                onChange={(e) => setOutputConfig({ ...outputConfig, port: parseInt(e.target.value) || 22 })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Użytkownik</label>
              <input
                type="text"
                value={outputConfig.username}
                onChange={(e) => setOutputConfig({ ...outputConfig, username: e.target.value })}
                placeholder="username"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Hasło</label>
              <div className="relative">
                <input
                  type={showOutputPassword ? 'text' : 'password'}
                  value={outputConfig.password}
                  onChange={(e) => setOutputConfig({ ...outputConfig, password: e.target.value })}
                  placeholder={savedOutputConfig?.password_set ? '••••••••' : 'Wprowadź hasło'}
                  className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowOutputPassword(!showOutputPassword)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  {showOutputPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
              {savedOutputConfig?.password_set && !outputConfig.password && (
                <p className="text-xs text-gray-500 mt-1">Pozostaw puste, aby zachować istniejące hasło</p>
              )}
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">Ścieżka docelowa</label>
              <input
                type="text"
                value={outputConfig.path}
                onChange={(e) => setOutputConfig({ ...outputConfig, path: e.target.value })}
                placeholder="/gtfs/output"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
          </div>

          <div className="mt-4 space-y-2">
            <p className="text-sm font-medium text-gray-700">Które pliki uploadować:</p>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={outputConfig.upload_merged}
                onChange={(e) => setOutputConfig({ ...outputConfig, upload_merged: e.target.checked })}
                className="w-4 h-4 text-green-600 rounded"
              />
              <FileArchive className="w-4 h-4 text-green-600" />
              <span className="text-sm text-gray-600">Pliki ze scalania GTFS (merged)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={outputConfig.upload_agc}
                onChange={(e) => setOutputConfig({ ...outputConfig, upload_agc: e.target.checked })}
                className="w-4 h-4 text-purple-600 rounded"
              />
              <Database className="w-4 h-4 text-purple-600" />
              <span className="text-sm text-gray-600">Pliki z konwersji AGC (BAK → GTFS)</span>
            </label>
          </div>

          {outputTestResult && (
            <div className={`mt-4 p-3 rounded-lg flex items-center gap-2 ${
              outputTestResult.success ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
            }`}>
              {outputTestResult.success ? <Check className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
              <span>{outputTestResult.message}</span>
            </div>
          )}

          <div className="flex gap-3 mt-6">
            <button
              onClick={() => { setOutputTestResult(null); testOutputMutation.mutate(outputConfig) }}
              disabled={testOutputMutation.isPending || !outputConfig.host}
              className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 disabled:opacity-50 flex items-center gap-2"
            >
              {testOutputMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <TestTube className="w-4 h-4" />}
              Testuj połączenie
            </button>
            <button
              onClick={() => saveOutputMutation.mutate(outputConfig)}
              disabled={saveOutputMutation.isPending}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
            >
              {saveOutputMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Zapisz
            </button>
          </div>
        </div>
      </div>

      {/* Eksport/Import ustawień */}
      <ExportImportSection />

      {/* Zarządzanie hasłem dostępu */}
      <PasswordSection hasPassword={hasPassword} />
    </div>
  )
}

function ExportImportSection() {
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [exportPassword, setExportPassword] = useState('')
  const [importPassword, setImportPassword] = useState('')
  const [showExportPassword, setShowExportPassword] = useState(false)
  const [showImportPassword, setShowImportPassword] = useState(false)
  const [exportResult, setExportResult] = useState<{ success: boolean; message: string } | null>(null)
  const [importResult, setImportResult] = useState<{ success: boolean; message: string } | null>(null)
  const [isExporting, setIsExporting] = useState(false)
  const [isImporting, setIsImporting] = useState(false)

  const handleExport = async () => {
    if (exportPassword.length < 8) {
      setExportResult({ success: false, message: 'Hasło musi mieć minimum 8 znaków' })
      return
    }

    setIsExporting(true)
    setExportResult(null)

    try {
      const response = await settingsApi.exportSettings(exportPassword)
      const blob = new Blob([response.data], { type: 'application/zip' })
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `gtfs_settings_${new Date().toISOString().slice(0, 10)}.zip`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      document.body.removeChild(a)
      setExportResult({ success: true, message: 'Ustawienia wyeksportowane pomyślnie' })
      setExportPassword('')
    } catch (error: any) {
      setExportResult({ success: false, message: error?.response?.data?.detail || 'Błąd eksportu' })
    } finally {
      setIsExporting(false)
    }
  }

  const handleImport = async (file: File) => {
    if (importPassword.length < 8) {
      setImportResult({ success: false, message: 'Hasło musi mieć minimum 8 znaków' })
      return
    }

    setIsImporting(true)
    setImportResult(null)

    try {
      const response = await settingsApi.importSettings(file, importPassword)
      setImportResult({
        success: true,
        message: `Zaimportowano: ${response.data.imported_files.join(', ')}`
      })
      setImportPassword('')
      // Odśwież wszystkie ustawienia
      queryClient.invalidateQueries({ queryKey: ['sftpConfig'] })
      queryClient.invalidateQueries({ queryKey: ['sftpAgcConfig'] })
      queryClient.invalidateQueries({ queryKey: ['sftpOutputConfig'] })
    } catch (error: any) {
      setImportResult({ success: false, message: error?.response?.data?.detail || 'Błąd importu' })
    } finally {
      setIsImporting(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  return (
    <div className="bg-white rounded-xl shadow-sm p-6">
      <h2 className="text-lg font-semibold flex items-center gap-2 mb-6">
        <Package className="w-5 h-5 text-gray-600" />
        Eksport / Import ustawień
      </h2>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Eksport */}
        <div className="border rounded-lg p-4">
          <h3 className="font-medium flex items-center gap-2 mb-4">
            <Download className="w-5 h-5 text-blue-600" />
            Eksport ustawień
          </h3>
          <p className="text-sm text-gray-500 mb-4">
            Eksportuje konfiguracje SFTP oraz pliki gtfs.ini i gtfs_config.xml.
            Hasła są szyfrowane.
          </p>

          <div className="mb-4">
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Hasło szyfrowania (min. 8 znaków)
            </label>
            <div className="relative">
              <input
                type={showExportPassword ? 'text' : 'password'}
                value={exportPassword}
                onChange={(e) => setExportPassword(e.target.value)}
                placeholder="Wprowadź hasło do szyfrowania"
                className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => setShowExportPassword(!showExportPassword)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
              >
                {showExportPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </button>
            </div>
          </div>

          {exportResult && (
            <div className={`mb-4 p-3 rounded-lg flex items-center gap-2 ${
              exportResult.success ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
            }`}>
              {exportResult.success ? <Check className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
              <span className="text-sm">{exportResult.message}</span>
            </div>
          )}

          <button
            onClick={handleExport}
            disabled={isExporting || exportPassword.length < 8}
            className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Eksportuj ustawienia
          </button>
        </div>

        {/* Import */}
        <div className="border rounded-lg p-4">
          <h3 className="font-medium flex items-center gap-2 mb-4">
            <Upload className="w-5 h-5 text-green-600" />
            Import ustawień
          </h3>
          <p className="text-sm text-gray-500 mb-4">
            Importuje ustawienia z pliku ZIP. Użyj tego samego hasła,
            które było użyte przy eksporcie.
          </p>

          <div className="mb-4">
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Hasło odszyfrowania
            </label>
            <div className="relative">
              <input
                type={showImportPassword ? 'text' : 'password'}
                value={importPassword}
                onChange={(e) => setImportPassword(e.target.value)}
                placeholder="Wprowadź hasło do odszyfrowania"
                className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => setShowImportPassword(!showImportPassword)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
              >
                {showImportPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </button>
            </div>
          </div>

          {importResult && (
            <div className={`mb-4 p-3 rounded-lg flex items-center gap-2 ${
              importResult.success ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
            }`}>
              {importResult.success ? <Check className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
              <span className="text-sm">{importResult.message}</span>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept=".zip"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) handleImport(file)
            }}
            className="hidden"
          />

          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isImporting || importPassword.length < 8}
            className="w-full px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {isImporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            Wybierz plik i importuj
          </button>
        </div>
      </div>
    </div>
  )
}

function PasswordSection({ hasPassword }: { hasPassword: boolean }) {
  const queryClient = useQueryClient()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showCurrentPassword, setShowCurrentPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [result, setResult] = useState<{ success: boolean; message: string } | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleSetPassword = async () => {
    if (newPassword.length < 4) {
      setResult({ success: false, message: 'Hasło musi mieć minimum 4 znaki' })
      return
    }
    if (newPassword !== confirmPassword) {
      setResult({ success: false, message: 'Hasła nie są identyczne' })
      return
    }

    setIsSubmitting(true)
    setResult(null)

    try {
      await settingsApi.setPassword(newPassword, hasPassword ? currentPassword : undefined)
      setResult({ success: true, message: hasPassword ? 'Hasło zostało zmienione' : 'Hasło zostało ustawione' })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      queryClient.invalidateQueries({ queryKey: ['settingsAuthStatus'] })
    } catch (error: any) {
      setResult({ success: false, message: error?.response?.data?.detail || 'Błąd ustawiania hasła' })
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleRemovePassword = async () => {
    if (!currentPassword) {
      setResult({ success: false, message: 'Wprowadź aktualne hasło' })
      return
    }

    setIsSubmitting(true)
    setResult(null)

    try {
      await settingsApi.removePassword(currentPassword)
      setResult({ success: true, message: 'Hasło zostało usunięte. Ustawienia są teraz dostępne bez hasła.' })
      setCurrentPassword('')
      queryClient.invalidateQueries({ queryKey: ['settingsAuthStatus'] })
    } catch (error: any) {
      setResult({ success: false, message: error?.response?.data?.detail || 'Błąd usuwania hasła' })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="bg-white rounded-xl shadow-sm p-6">
      <h2 className="text-lg font-semibold flex items-center gap-2 mb-6">
        <Key className="w-5 h-5 text-gray-600" />
        Zabezpieczenie ustawień hasłem
      </h2>

      <div className="max-w-md">
        {hasPassword ? (
          <>
            <p className="text-sm text-gray-500 mb-4">
              Ustawienia są chronione hasłem. Możesz zmienić hasło lub je usunąć.
            </p>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Aktualne hasło</label>
                <div className="relative">
                  <input
                    type={showCurrentPassword ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Wprowadź aktualne hasło"
                    className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    {showCurrentPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
              </div>

              <div className="border-t pt-4">
                <p className="text-sm font-medium text-gray-700 mb-3">Zmień hasło:</p>
                <div className="space-y-3">
                  <div>
                    <label className="block text-sm text-gray-600 mb-1">Nowe hasło (min. 4 znaki)</label>
                    <div className="relative">
                      <input
                        type={showNewPassword ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Wprowadź nowe hasło"
                        className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword(!showNewPassword)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                      >
                        {showNewPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm text-gray-600 mb-1">Powtórz nowe hasło</label>
                    <input
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Powtórz nowe hasło"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              </div>
            </div>

            {result && (
              <div className={`mt-4 p-3 rounded-lg flex items-center gap-2 ${
                result.success ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
              }`}>
                {result.success ? <Check className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
                <span className="text-sm">{result.message}</span>
              </div>
            )}

            <div className="flex gap-3 mt-6">
              <button
                onClick={handleSetPassword}
                disabled={isSubmitting || !currentPassword || !newPassword || !confirmPassword}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
              >
                {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Key className="w-4 h-4" />}
                Zmień hasło
              </button>
              <button
                onClick={handleRemovePassword}
                disabled={isSubmitting || !currentPassword}
                className="px-4 py-2 bg-red-100 text-red-700 rounded-lg hover:bg-red-200 disabled:opacity-50 flex items-center gap-2"
              >
                {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
                Usuń hasło
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-gray-500 mb-4">
              Ustawienia nie są chronione hasłem. Ustaw hasło, aby ograniczyć dostęp.
            </p>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Nowe hasło (min. 4 znaki)</label>
                <div className="relative">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Wprowadź hasło"
                    className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    {showNewPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Powtórz hasło</label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Powtórz hasło"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {result && (
              <div className={`mt-4 p-3 rounded-lg flex items-center gap-2 ${
                result.success ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
              }`}>
                {result.success ? <Check className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
                <span className="text-sm">{result.message}</span>
              </div>
            )}

            <button
              onClick={handleSetPassword}
              disabled={isSubmitting || !newPassword || !confirmPassword}
              className="mt-6 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
            >
              {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
              Ustaw hasło
            </button>
          </>
        )}
      </div>
    </div>
  )
}
