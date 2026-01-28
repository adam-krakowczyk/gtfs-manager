import { Routes, Route, NavLink } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Bus, Download, Layers, MapPin, Clock, BarChart3, Settings, History, Database, GitCompare } from 'lucide-react'
import { gtfsApi } from './services/api'

import FilesPage from './pages/FilesPage'
import RoutesPage from './pages/RoutesPage'
import StopsPage from './pages/StopsPage'
import TimetablePage from './pages/TimetablePage'
import SettingsPage from './pages/SettingsPage'
import LogsPage from './pages/LogsPage'
import AgcPage from './pages/AgcPage'
import ComparePage from './pages/ComparePage'

function App() {
  const { data: feedInfo } = useQuery({
    queryKey: ['feedInfo'],
    queryFn: () => gtfsApi.getFeedInfo().then(r => r.data)
  })

  const { data: stats } = useQuery({
    queryKey: ['stats'],
    queryFn: () => gtfsApi.getStats().then(r => r.data)
  })

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${
      isActive
        ? 'bg-blue-600 text-white'
        : 'text-gray-600 hover:bg-gray-100'
    }`

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white shadow-sm border-b">
        <div className="max-w-7xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Bus className="w-8 h-8 text-blue-600" />
              <div>
                <h1 className="text-xl font-bold text-gray-900">GTFS Manager</h1>
                <p className="text-sm text-gray-500">ZTM Metropolia GZM</p>
              </div>
            </div>

            {feedInfo && (
              <div className="text-right text-sm">
                {feedInfo.dataset_name && (
                  <p className="text-indigo-600 font-medium">{feedInfo.dataset_name}</p>
                )}
                <p className="text-gray-600">
                  Dane: {feedInfo.start_date?.slice(0, 4)}-{feedInfo.start_date?.slice(4, 6)}-{feedInfo.start_date?.slice(6, 8)}
                  {' - '}
                  {feedInfo.end_date?.slice(0, 4)}-{feedInfo.end_date?.slice(4, 6)}-{feedInfo.end_date?.slice(6, 8)}
                </p>
                <p className="text-gray-400">Wersja: {feedInfo.version}</p>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 py-6">
        <div className="flex gap-6">
          {/* Sidebar */}
          <nav className="w-64 flex-shrink-0">
            <div className="bg-white rounded-xl shadow-sm p-4 space-y-2">
              <NavLink to="/" className={navLinkClass} end>
                <Download className="w-5 h-5" />
                Pliki GTFS
              </NavLink>
              <NavLink to="/agc" className={navLinkClass}>
                <Database className="w-5 h-5" />
                Backup AGC
              </NavLink>
              <NavLink to="/compare" className={navLinkClass}>
                <GitCompare className="w-5 h-5" />
                Porównanie
              </NavLink>
              <NavLink to="/routes" className={navLinkClass}>
                <Layers className="w-5 h-5" />
                Linie
              </NavLink>
              <NavLink to="/stops" className={navLinkClass}>
                <MapPin className="w-5 h-5" />
                Przystanki
              </NavLink>
              <NavLink to="/timetable" className={navLinkClass}>
                <Clock className="w-5 h-5" />
                Rozkład jazdy
              </NavLink>
              <NavLink to="/logs" className={navLinkClass}>
                <History className="w-5 h-5" />
                Logi
              </NavLink>

              <hr className="my-2 border-gray-200" />

              <NavLink to="/settings" className={navLinkClass}>
                <Settings className="w-5 h-5" />
                Ustawienia
              </NavLink>
            </div>

            {/* Stats */}
            {stats && stats.routes > 0 && (
              <div className="bg-white rounded-xl shadow-sm p-4 mt-4">
                <h3 className="font-semibold text-gray-700 mb-3 flex items-center gap-2">
                  <BarChart3 className="w-4 h-4" />
                  Statystyki
                </h3>
                {stats.dataset_name && (
                  <div className="mb-3 px-2 py-1 bg-indigo-50 rounded text-xs text-indigo-700 font-medium truncate" title={stats.dataset_name}>
                    {stats.dataset_name}
                  </div>
                )}
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-500">Linie:</span>
                    <span className="font-medium">{stats.routes.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500">Przystanki:</span>
                    <span className="font-medium">{stats.stops.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500">Kursy:</span>
                    <span className="font-medium">{stats.trips.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500">Odjazdy:</span>
                    <span className="font-medium">{stats.stop_times.toLocaleString()}</span>
                  </div>
                </div>
              </div>
            )}
          </nav>

          {/* Main content */}
          <main className="flex-1">
            <Routes>
              <Route path="/" element={<FilesPage />} />
              <Route path="/agc" element={<AgcPage />} />
              <Route path="/compare" element={<ComparePage />} />
              <Route path="/routes" element={<RoutesPage />} />
              <Route path="/stops" element={<StopsPage />} />
              <Route path="/timetable" element={<TimetablePage />} />
              <Route path="/logs" element={<LogsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Routes>
          </main>
        </div>
      </div>
    </div>
  )
}

export default App
