import { createContext, useContext, useState, useEffect, ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { filesApi, agcApi } from '../services/api'

interface TaskContextType {
  // Download tasks (files)
  downloadTaskId: string | null
  setDownloadTaskId: (id: string | null) => void
  downloadStatus: any | null

  // AGC conversion tasks
  agcTaskId: string | null
  setAgcTaskId: (id: string | null) => void
  agcTask: any | null

  // AGC backup download
  agcDownloadTaskId: string | null
  setAgcDownloadTaskId: (id: string | null) => void
  agcDownloadStatus: any | null
}

const TaskContext = createContext<TaskContextType | undefined>(undefined)

export function TaskProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()

  // Restore task IDs from localStorage on mount
  const [downloadTaskId, setDownloadTaskIdState] = useState<string | null>(() => {
    return localStorage.getItem('downloadTaskId')
  })
  const [agcTaskId, setAgcTaskIdState] = useState<string | null>(() => {
    return localStorage.getItem('agcTaskId')
  })
  const [agcDownloadTaskId, setAgcDownloadTaskIdState] = useState<string | null>(() => {
    return localStorage.getItem('agcDownloadTaskId')
  })

  // Persist task IDs to localStorage
  const setDownloadTaskId = (id: string | null) => {
    setDownloadTaskIdState(id)
    if (id) {
      localStorage.setItem('downloadTaskId', id)
    } else {
      localStorage.removeItem('downloadTaskId')
    }
  }

  const setAgcTaskId = (id: string | null) => {
    setAgcTaskIdState(id)
    if (id) {
      localStorage.setItem('agcTaskId', id)
    } else {
      localStorage.removeItem('agcTaskId')
    }
  }

  const setAgcDownloadTaskId = (id: string | null) => {
    setAgcDownloadTaskIdState(id)
    if (id) {
      localStorage.setItem('agcDownloadTaskId', id)
    } else {
      localStorage.removeItem('agcDownloadTaskId')
    }
  }

  // Poll download status
  const { data: downloadStatus, error: downloadError } = useQuery({
    queryKey: ['downloadStatus', downloadTaskId],
    queryFn: () => filesApi.getTaskStatus(downloadTaskId!).then(r => r.data),
    enabled: !!downloadTaskId,
    refetchInterval: downloadTaskId ? 1000 : false,
    retry: false
  })

  // Poll AGC task status
  const { data: agcTaskData } = useQuery({
    queryKey: ['agcRunningTask'],
    queryFn: () => agcApi.getRunningTask().then(r => r.data),
    refetchInterval: agcTaskId ? 1000 : 5000
  })

  // Poll AGC download status
  const { data: agcDownloadStatus, error: agcDownloadError } = useQuery({
    queryKey: ['agcDownloadStatus', agcDownloadTaskId],
    queryFn: () => filesApi.getTaskStatus(agcDownloadTaskId!).then(r => r.data),
    enabled: !!agcDownloadTaskId,
    refetchInterval: agcDownloadTaskId ? 1000 : false,
    retry: false
  })

  // Clear task on 404 error (task not found - e.g. after backend restart)
  useEffect(() => {
    if (downloadError && downloadTaskId) {
      console.warn('Download task not found, clearing state')
      setDownloadTaskId(null)
    }
  }, [downloadError, downloadTaskId])

  useEffect(() => {
    if (agcDownloadError && agcDownloadTaskId) {
      console.warn('AGC download task not found, clearing state')
      setAgcDownloadTaskId(null)
    }
  }, [agcDownloadError, agcDownloadTaskId])

  // Clear download task when completed
  useEffect(() => {
    if (downloadStatus && (downloadStatus.status === 'completed' || downloadStatus.status === 'error')) {
      // Delay clearing to allow UI to show completion
      setTimeout(() => {
        setDownloadTaskId(null)
        queryClient.invalidateQueries({ queryKey: ['localFiles'] })
        queryClient.invalidateQueries({ queryKey: ['mergedFiles'] })
      }, 2000)
    }
  }, [downloadStatus?.status, queryClient])

  // Clear AGC task when completed
  useEffect(() => {
    const task = agcTaskData?.task
    if (task && (task.status === 'completed' || task.status === 'error' || task.status === 'cancelled')) {
      setTimeout(() => {
        setAgcTaskId(null)
        queryClient.invalidateQueries({ queryKey: ['datasets'] })
        queryClient.invalidateQueries({ queryKey: ['feedInfo'] })
        queryClient.invalidateQueries({ queryKey: ['stats'] })
        queryClient.invalidateQueries({ queryKey: ['agcTasks'] })
      }, 2000)
    }
  }, [agcTaskData?.task?.status, queryClient])

  // Clear AGC download task when completed
  useEffect(() => {
    if (agcDownloadStatus && (agcDownloadStatus.status === 'completed' || agcDownloadStatus.status === 'error')) {
      setTimeout(() => {
        setAgcDownloadTaskId(null)
        queryClient.invalidateQueries({ queryKey: ['agcLocalBackups'] })
      }, 2000)
    }
  }, [agcDownloadStatus?.status, queryClient])

  return (
    <TaskContext.Provider value={{
      downloadTaskId,
      setDownloadTaskId,
      downloadStatus,
      agcTaskId,
      setAgcTaskId,
      agcTask: agcTaskData?.task || null,
      agcDownloadTaskId,
      setAgcDownloadTaskId,
      agcDownloadStatus
    }}>
      {children}
    </TaskContext.Provider>
  )
}

export function useTaskContext() {
  const context = useContext(TaskContext)
  if (context === undefined) {
    throw new Error('useTaskContext must be used within a TaskProvider')
  }
  return context
}
