import axios from 'axios'

const api = axios.create({
  baseURL: '/api',
  timeout: 120000
})

// Types
export interface FileInfo {
  filename: string
  source?: string
  url?: string
  date?: string
  version?: string
  size?: number
  downloaded_at?: string
  created_at?: string
  path?: string
}

export interface Stop {
  stop_id: string
  stop_code?: string
  stop_name: string
  stop_lat: number
  stop_lon: number
  stop_url?: string
  city?: string
  street?: string
}

export interface City {
  city: string
  stop_count: number
}

export interface Route {
  route_id: string
  route_short_name: string
  route_long_name: string
  route_type: number
  route_color?: string
  route_text_color?: string
  directions?: { headsign: string; direction_id: number }[]
}

export interface Departure {
  route_short_name: string
  route_long_name: string
  trip_headsign: string
  departure_time: string
  route_type: number
}

export interface TaskStatus {
  status: 'running' | 'completed' | 'error'
  progress?: number
  total?: number
  message?: string
  error?: string
  result?: string
  filename?: string
  stats?: Record<string, number>
}

export interface FeedInfo {
  publisher_name: string
  start_date: string
  end_date: string
  version: string
  loaded_at: string
  dataset_name?: string
  dataset_id?: number
}

export interface SftpConfig {
  host: string
  port: number
  username: string
  password: string
  path: string
  enabled: boolean
  days_limit: number
  password_set?: boolean
}

export interface SftpOutputConfig {
  host: string
  port: number
  username: string
  password: string
  path: string
  enabled: boolean
  upload_merged: boolean
  upload_agc: boolean
  password_set?: boolean
}

export interface DownloadFileRequest {
  url?: string
  filename: string
  source: 'web' | 'sftp'
}

export interface OperationLog {
  id: number
  operation_type: 'merge' | 'load' | 'download'
  status: 'running' | 'success' | 'error'
  started_at: string
  finished_at: string | null
  source_files: string[]
  result_file: string | null
  routes_count: number | null
  stops_count: number | null
  trips_count: number | null
  stop_times_count: number | null
  calendar_count: number | null
  feed_start_date: string | null
  feed_end_date: string | null
  feed_version: string | null
  error_message: string | null
  details: any
}

export interface Stats {
  routes: number
  stops: number
  trips: number
  stop_times: number
  services: number
  dataset_name?: string
  dataset_id?: number
}

export interface Dataset {
  id: number
  name: string
  source_file: string
  source_type: string
  loaded_at: string | null
  feed_start_date: string | null
  feed_end_date: string | null
  feed_version: string | null
  is_primary: boolean
  routes_count: number | null
  stops_count: number | null
  trips_count: number | null
  stop_times_count: number | null
}

export interface CalendarDates {
  change_dates: string[]
  feed_start_date: string | null
  feed_end_date: string | null
}

export interface RouteShape {
  shape_id: string
  coordinates: [number, number][]
  stops: {
    stop_id: string
    stop_name: string
    stop_lat: number
    stop_lon: number
    sequence: number
  }[]
}

// API functions
export const filesApi = {
  getAvailable: () => api.get<{ web: FileInfo[]; sftp: FileInfo[] }>('/files/available'),
  getLocal: () => api.get<FileInfo[]>('/files/local'),
  getMerged: () => api.get<FileInfo[]>('/files/merged'),
  download: (files: string[]) => api.post<{ task_id: string }>('/files/download', { files }),
  downloadV2: (files: DownloadFileRequest[]) => api.post<{ task_id: string }>('/files/download-v2', { files }),
  merge: (files: string[]) => api.post<{ task_id: string }>('/files/merge', { files }),
  load: (filename: string, replacePrimary: boolean = true) =>
    api.post<{ task_id: string }>(`/files/load?filename=${filename}&replace_primary=${replacePrimary}`),
  getTaskStatus: (taskId: string) => api.get<TaskStatus>(`/tasks/${taskId}`),
  deleteLocal: (filename: string) => api.delete(`/files/local/${filename}`),
  deleteMerged: (filename: string) => api.delete(`/files/merged/${filename}`),
  clearDatabase: () => api.delete<{ task_id: string; message: string }>('/data'),
  uploadToSftp: (filename: string, fileType: 'merged' | 'agc' = 'merged') =>
    api.post<{ task_id: string; message: string }>(`/files/upload-sftp?filename=${encodeURIComponent(filename)}&file_type=${fileType}`)
}

export const settingsApi = {
  // Autoryzacja do ustawień
  getAuthStatus: () => api.get<{ has_password: boolean }>('/settings/auth/status'),
  verifyPassword: (password: string) =>
    api.post<{ valid: boolean }>(`/settings/auth/verify?password=${encodeURIComponent(password)}`),
  setPassword: (newPassword: string, currentPassword?: string) => {
    const params = new URLSearchParams({ new_password: newPassword })
    if (currentPassword) params.append('current_password', currentPassword)
    return api.post<{ message: string }>(`/settings/auth/set-password?${params}`)
  },
  removePassword: (currentPassword: string) =>
    api.post<{ message: string }>(`/settings/auth/remove-password?current_password=${encodeURIComponent(currentPassword)}`),

  getSftp: () => api.get<SftpConfig>('/settings/sftp'),
  saveSftp: (config: SftpConfig) => api.post('/settings/sftp', config),
  testSftp: (config: SftpConfig) => api.post<{ success: boolean; message: string; files_count?: number }>('/settings/sftp/test', config),
  // SFTP dla AGC (pliki BAK)
  getSftpAgc: () => api.get<SftpConfig>('/settings/sftp-agc'),
  saveSftpAgc: (config: SftpConfig) => api.post('/settings/sftp-agc', config),
  testSftpAgc: (config: SftpConfig) => api.post<{ success: boolean; message: string; files_count?: number }>('/settings/sftp-agc/test', config),
  // SFTP dla plików wynikowych (upload)
  getSftpOutput: () => api.get<SftpOutputConfig>('/settings/sftp-output'),
  saveSftpOutput: (config: SftpOutputConfig) => api.post('/settings/sftp-output', config),
  testSftpOutput: (config: SftpOutputConfig) => api.post<{ success: boolean; message: string }>('/settings/sftp-output/test', config),
  // Eksport/Import ustawień
  exportSettings: (password: string) =>
    api.get('/settings/export', {
      params: { encryption_password: password },
      responseType: 'blob'
    }),
  importSettings: (file: File, password: string) => {
    const formData = new FormData()
    formData.append('file', file)
    return api.post<{ success: boolean; message: string; imported_files: string[] }>(
      `/settings/import?encryption_password=${encodeURIComponent(password)}`,
      formData,
      { headers: { 'Content-Type': 'multipart/form-data' } }
    )
  }
}

export const logsApi = {
  getLogs: (operationType?: string, limit?: number) =>
    api.get<OperationLog[]>('/logs', { params: { operation_type: operationType, limit } }),
  getLog: (id: number) => api.get<OperationLog>(`/logs/${id}`),
  clearLogs: () => api.delete('/logs')
}

export interface AgcBackup {
  filename: string
  date: string
  date_raw: string
  size: number
  source: string
}

export interface AgcTask {
  task_id: string
  status: 'pending' | 'running' | 'completed' | 'error' | 'cancelled'
  created_at: string | null
  started_at: string | null
  finished_at: string | null
  backup_filename: string
  days_ahead: number
  progress: number
  progress_message: string | null
  current_step: string | null
  result_file: string | null
  routes_count: number | null
  stops_count: number | null
  trips_count: number | null
  stop_times_count: number | null
  calendar_count: number | null
  feed_start_date: string | null
  feed_end_date: string | null
  error_message: string | null
  logs?: Array<{ time: string; elapsed: number; level: string; message: string }>
}

export interface AgcScheduleConfig {
  enabled: boolean
  cron_hour: number
  cron_minute: number
  days_ahead: number
  auto_select_latest: boolean
}

export interface LocalAgcBackup {
  filename: string
  date: string | null
  size: number
  downloaded_at: string
}

export interface AgcGtfsConfig {
  files: {
    gtfs_ini: { path: string; exists: boolean }
    gtfs_config_xml: { path: string; exists: boolean }
  }
  agency: { name: string; url: string; phone: string }
  publisher: { name: string; url: string; email: string }
  urls: { line_url: string; stop_url: string }
  defaults: { days_to_export: number }
  line_mapping: { enabled: boolean; count: number; sample: Record<string, string> }
}

export const agcApi = {
  getBackups: (days?: number) => api.get<{ backups: AgcBackup[] }>('/agc/backups', { params: { days } }),
  getLocalBackups: () => api.get<{ backups: LocalAgcBackup[] }>('/agc/backups/local'),
  downloadBackup: (filename: string) => api.post<{ task_id: string }>('/agc/backups/download', { filename }),
  deleteLocalBackup: (filename: string) => api.delete(`/agc/backups/local/${filename}`),
  convert: (filename: string, days_ahead: number = 14) =>
    api.post<{ task_id: string }>('/agc/convert', { filename, days_ahead }),
  cancelTask: (taskId: string) => api.post<{ message: string }>(`/agc/tasks/${taskId}/cancel`),
  getStatus: () => api.get<{ status: string; server?: string; error?: string }>('/agc/status'),
  getConfig: () => api.get<AgcGtfsConfig>('/agc/config'),
  getTasks: (limit?: number) => api.get<{ tasks: AgcTask[] }>('/agc/tasks', { params: { limit } }),
  getTask: (taskId: string) => api.get<AgcTask>(`/agc/tasks/${taskId}`),
  getRunningTask: () => api.get<{ task: AgcTask | null }>('/agc/tasks/running/current'),
  getSchedule: () => api.get<AgcScheduleConfig>('/agc/schedule'),
  saveSchedule: (config: AgcScheduleConfig) => api.post<{ message: string }>('/agc/schedule', config)
}

export const gtfsApi = {
  getFeedInfo: () => api.get<FeedInfo | null>('/feed-info'),
  getStats: () => api.get<Stats>('/stats'),
  getDatasets: () => api.get<{ datasets: Dataset[] }>('/datasets'),
  recalculateStats: () => api.post<{ message: string; updated: any[] }>('/datasets/recalculate-stats'),
  removeDuplicates: () => api.delete<{ message: string; removed: any[] }>('/datasets/duplicates'),
  getRoutes: (search?: string) => api.get<Route[]>('/routes', { params: { search, limit: 1500 } }),
  getRoute: (routeId: string) => api.get<Route>(`/routes/${routeId}`),
  getRouteStops: (routeId: string, directionId: number = 0) =>
    api.get<Stop[]>(`/routes/${routeId}/stops`, { params: { direction_id: directionId } }),
  getRouteShape: (routeId: string, directionId: number = 0) =>
    api.get<RouteShape>(`/routes/${routeId}/shape`, { params: { direction_id: directionId } }),
  getRouteTimetable: (routeId: string, directionId: number, stopId?: string, date?: string) =>
    api.get(`/routes/${routeId}/timetable`, { params: { direction_id: directionId, stop_id: stopId, date_str: date } }),
  getStops: (search?: string) => api.get<Stop[]>('/stops', { params: { search, limit: 100 } }),
  getAllStops: () => api.get<Stop[]>('/stops/all'),
  getStop: (stopId: string) => api.get<Stop>(`/stops/${stopId}`),
  getStopDepartures: (stopId: string, date?: string, timeFrom?: string) =>
    api.get<Departure[]>(`/stops/${stopId}/departures`, { params: { date_str: date, time_from: timeFrom } }),
  getCities: () => api.get<City[]>('/cities'),
  getCityStops: (city: string, search?: string) =>
    api.get<Stop[]>(`/cities/${encodeURIComponent(city)}/stops`, { params: { search, limit: 200 } }),
  getCalendarDates: () => api.get<CalendarDates>('/calendar/dates'),
  getInactiveStops: () => api.get<{ count: number; stops: Stop[] }>('/stops/inactive')
}

export default api
