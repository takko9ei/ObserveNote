import { useCallback, useEffect, useState } from 'react'
import { type SpeciesSummary } from './api'

export function useRequest<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((previous) => previous + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setData(undefined)
    setError('')
    load(signal).then(
      (result) => { if (!signal.aborted) setData(result) },
      (reason) => { if (!signal.aborted) setError(reason.message || '无法连接服务器') },
    )
    return () => controller.abort()
  }, [load, attempt])
  return { data, error, retry }
}

export function Status({ error, retry }: { error: string; retry: () => void }) {
  return error ? <>
    <p role="alert">{error}</p>
    <button type="button" onClick={retry}>重试</button>
  </> : <p role="status">加载中…</p>
}

export function Names({ species }: { species: SpeciesSummary }) {
  return <><strong>{species.name_zh}</strong><span className="names">{species.name_en} · <i>{species.scientific_name}</i></span></>
}

export const formatDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
