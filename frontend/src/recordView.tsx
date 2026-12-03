import { useEffect, useState } from 'react'
import { type SpeciesSummary } from './api'

export function useRequest<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    setData(undefined)
    setError('')
    load().then(
      (result) => { if (current) setData(result) },
      (reason) => { if (current) setError(reason.message || '无法连接服务器') },
    )
    return () => { current = false }
  }, [load])
  return { data, error }
}

export function Status({ error }: { error: string }) {
  return error ? <p role="alert">{error}</p> : <p role="status">加载中…</p>
}

export function Names({ species }: { species: SpeciesSummary }) {
  return <><strong>{species.name_zh}</strong><span className="names">{species.name_en} · <i>{species.scientific_name}</i></span></>
}

export const formatDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
