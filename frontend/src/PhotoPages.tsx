import { type FormEvent, useCallback, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, type Photo } from './api'
import { formatDate, Names, Status, useRequest } from './recordView'

function GalleryPhoto({ photo, onRemove }: { photo: Photo; onRemove: () => void }) {
  const [caption, setCaption] = useState(photo.caption ?? '')
  const [savedCaption, setSavedCaption] = useState(caption)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const result = await api.saveCaption(photo.id, caption)
      setCaption(result.caption ?? '')
      setSavedCaption(result.caption ?? '')
      setStatus('说明已保存。')
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!window.confirm('删除这张照片？')) return
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await api.deletePhoto(photo.id)
      onRemove()
    } catch (reason) {
      setError((reason as Error).message)
      setBusy(false)
    }
  }

  return <li>
    <a href={photo.file_url} target="_blank" rel="noopener" aria-label="在新标签页查看原图">
      <img src={photo.thumb_url} alt={savedCaption} loading="lazy" />
    </a>
    <form className="photo-caption" onSubmit={save}>
      <label>照片说明<input value={caption} disabled={busy} onChange={(event) => {
        setCaption(event.target.value)
        setStatus('')
      }} /></label>
      <div className="actions">
        <button disabled={busy || caption === savedCaption}>保存说明</button>
        <button type="button" className="danger" disabled={busy} onClick={remove}>删除照片</button>
      </div>
      {error && <span role="alert">{error}</span>}
      {status && <span role="status">{status}</span>}
    </form>
  </li>
}

export function PhotoGallery({ id }: { id: string }) {
  const load = useCallback(() => api.observationPhotos(id), [id])
  const { data, error, retry } = useRequest(load)
  const [removed, setRemoved] = useState<number[]>([])
  const photos = data?.filter((photo) => !removed.includes(photo.id))

  return <section className="photo-gallery">
    <h2>照片</h2>
    {!photos ? <Status error={error} retry={retry} /> : photos.length
      ? <ul className="photo-grid">{photos.map((photo) =>
        <GalleryPhoto key={photo.id} photo={photo} onRemove={() => setRemoved((ids) => [...ids, photo.id])} />
      )}</ul>
      : <p>这条观察还没有照片。</p>}
  </section>
}

export function PhotoWall() {
  const [params] = useSearchParams()
  const requestedPage = Number(params.get('page'))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  return <>
    <h1 tabIndex={-1}>照片墙</h1>
    <PhotoWallResults key={page} page={page} />
  </>
}

function PhotoWallResults({ page }: { page: number }) {
  const [load] = useState(() => () => api.photoWall(page))
  const { data, error, retry } = useRequest(load)
  if (!data) return <Status error={error} retry={retry} />

  const pages = Math.max(1, Math.ceil(data.total / data.page_size))
  return <>
    {data.items.length ? <ul className="photo-grid">{data.items.map((photo) =>
      <li key={photo.id}><Link to={`/observations/${photo.observation_id}`}>
        <img src={photo.thumb_url} alt={photo.caption ?? ''} loading="lazy" />
        <div className="photo-summary">
          <Names species={photo.observation.species} />
          <span className="metadata">
            <span>{photo.observation.location_name}</span>
            <time dateTime={photo.observation.observed_at}>{formatDate.format(new Date(photo.observation.observed_at))}</time>
          </span>
        </div>
      </Link></li>)}
    </ul> : <p>{page > 1 ? '这一页没有照片。' : '还没有上传照片。'}</p>}
    {(pages > 1 || page > 1) && <nav className="pagination" aria-label="照片分页">
      {page > 1 && <Link to={`?page=${Math.min(page - 1, pages)}`}>上一页</Link>}
      <span>第 {page} 页，共 {pages} 页</span>
      {page < pages && <Link to={`?page=${page + 1}`}>下一页</Link>}
    </nav>}
  </>
}
