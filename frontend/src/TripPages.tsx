import { flushSync } from 'react-dom'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, type Trip, type TripDetail } from './api'
import { formatDate, Names, Status, useRequest } from './recordView'

export function TripList() {
  const [params] = useSearchParams()
  const requested = Number(params.get('page'))
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1
  return <>
    <div className="heading"><h1 tabIndex={-1}>出行</h1><Link className="button" to="/trips/new">新建出行</Link></div>
    <TripResults key={page} page={page} />
  </>
}

function TripResults({ page }: { page: number }) {
  const load = useCallback(() => api.trips(page), [page])
  const { data, error, retry } = useRequest(load)
  if (!data) return <Status error={error} retry={retry} />
  const pages = Math.max(1, Math.ceil(data.total / data.page_size))
  return <>
    {data.items.length ? <ul className="records">
      {data.items.map((trip) => <li key={trip.id}><Link to={`/trips/${trip.id}`}>
        <strong>{trip.title}</strong>
        <span className="metadata"><time dateTime={trip.date}>{trip.date}</time>
          {trip.location_name && <span>{trip.location_name}</span>}
          <span>{trip.observation_count} 条观察</span>
        </span>
      </Link></li>)}
    </ul> : <p>{data.total ? '这一页没有出行记录。' : '还没有出行记录。'}</p>}
    {(pages > 1 || page > 1) && <nav className="pagination" aria-label="出行分页">
      {page > 1 && <Link to={`?page=${Math.min(page - 1, pages)}`}>上一页</Link>}
      <span>第 {page} 页，共 {pages} 页</span>
      {page < pages && <Link to={`?page=${page + 1}`}>下一页</Link>}
    </nav>}
  </>
}

function TripForm({ trip }: { trip?: Trip }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancel = trip ? `/trips/${trip.id}` : '/trips'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const saved = await api.saveTrip({
        title: String(fields.get('title')).trim(),
        date: String(fields.get('date')),
        location_name: String(fields.get('location_name')).trim(),
        notes: String(fields.get('notes')).trim() || null,
      }, trip?.id)
      navigate(`/trips/${saved.id}`, { replace: true })
    } catch (reason) {
      setError((reason as Error).message)
      setBusy(false)
    }
  }

  return <>
    <Link to={cancel}>返回</Link>
    <h1 tabIndex={-1}>{trip ? '编辑出行' : '新建出行'}</h1>
    <form onSubmit={submit}>
      <label>名称<input name="title" defaultValue={trip?.title} required pattern=".*\S.*" title="请输入出行名称" /></label>
      <div className="fields">
        <label>日期<input name="date" type="date" defaultValue={trip?.date} required /></label>
        <label>地点名<input name="location_name" defaultValue={trip?.location_name} /></label>
      </div>
      <label>备注<textarea name="notes" rows={4} defaultValue={trip?.notes ?? ''} /></label>
      {error && <p role="alert">{error}</p>}
      <div className="actions"><button disabled={busy}>保存出行</button><Link to={cancel}>取消</Link></div>
    </form>
  </>
}

function TripDetails({ trip }: { trip: TripDetail }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function remove() {
    if (!window.confirm('删除这次出行？原有观察会保留，并解除出行归属。')) return
    setBusy(true)
    setError('')
    try {
      await api.deleteTrip(trip.id)
      navigate('/trips', { replace: true })
    } catch (reason) {
      setError((reason as Error).message)
      setBusy(false)
    }
  }

  return <div className="print-checklist">
    <Link className="no-print" to="/trips">返回出行列表</Link>
    <ChecklistHeading title={trip.title} />
    <dl className="details">
      <dt>日期</dt><dd><time dateTime={trip.date}>{trip.date}</time></dd>
      <dt>地点</dt><dd>{trip.location_name || '—'}</dd>
      <dt className="no-print">备注</dt><dd className="notes no-print">{trip.notes ?? '—'}</dd>
    </dl>
    <div className="actions no-print">
      <Link className="button" to={`/trips/${trip.id}/edit`}>编辑出行</Link>
      <button className="danger" disabled={busy} onClick={remove}>删除出行</button>
    </div>
    {error && <p className="no-print" role="alert">{error}</p>}
    <section className="trip-checklist">
      <div className="heading">
        <h2>观察清单（{trip.observations.length}）</h2>
        <Link className="button no-print" to={`/observations/new?trip_id=${trip.id}`}>新建观察</Link>
      </div>
      {trip.observations.length ? <ul className="records">
        {trip.observations.map((item) => <li key={item.id}><Link to={`/observations/${item.id}`}>
          <Names species={item.species} />
          <span className="metadata"><time dateTime={item.observed_at}>{formatDate.format(new Date(item.observed_at))}</time>
            <span>{item.location_name}</span><span>{item.count} 个</span>
          </span>
        </Link></li>)}
      </ul> : <p>这次出行还没有观察记录。</p>}
    </section>
  </div>
}

function LoadedTrip({ id, edit }: { id: string; edit: boolean }) {
  const load = useCallback(() => api.trip(id), [id])
  const { data, error, retry } = useRequest(load)
  if (!data) return <Status error={error} retry={retry} />
  return edit ? <TripForm trip={data} /> : <TripDetails trip={data} />
}

export function TripRoute({ edit = false }: { edit?: boolean }) {
  const { id } = useParams()
  return id ? <LoadedTrip key={`${id}:${edit}`} id={id} edit={edit} /> : <TripForm />
}

const formatDay = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' })

function ChecklistHeading({ title, ready = true }: { title: string; ready?: boolean }) {
  const [printedAt, setPrintedAt] = useState(() => new Date())

  useEffect(() => {
    function updatePrintDate() {
      flushSync(() => setPrintedAt(new Date()))
    }
    window.addEventListener('beforeprint', updatePrintDate)
    return () => window.removeEventListener('beforeprint', updatePrintDate)
  }, [])

  return <>
    <div className="heading">
      <h1 tabIndex={-1}>{title}</h1>
      {ready && <button className="no-print" type="button" onClick={() => window.print()}>打印</button>}
    </div>
    <p className="print-date">
      打印日期 <time dateTime={printedAt.toISOString()}>{formatDay.format(printedAt)}</time>
    </p>
  </>
}

export function LifeList() {
  const { data, error, retry } = useRequest(api.lifeList)
  return <div className="print-checklist">
    <ChecklistHeading title="生命清单" ready={Boolean(data)} />
    {!data ? <Status error={error} retry={retry} /> : data.length ? <div className="table-scroll" tabIndex={0} role="region" aria-label="生命清单表格">
      <table className="life-list" aria-label="生命清单">
        <thead><tr><th scope="col">物种</th><th scope="col">首见日期</th>
          <th scope="col">观察次数</th><th className="no-print" scope="col">最近日期</th></tr></thead>
        <tbody>{data.map((species) => <tr key={species.id}>
          <th scope="row"><Link to={`/species/${species.id}`}><Names species={species} /></Link></th>
          <td><time dateTime={species.first_observed_at}>{formatDay.format(new Date(species.first_observed_at))}</time></td>
          <td>{species.observation_count}</td>
          <td className="no-print"><time dateTime={species.last_observed_at}>{formatDay.format(new Date(species.last_observed_at))}</time></td>
        </tr>)}</tbody>
      </table>
    </div> : <p>记录观察后，物种会自动加入生命清单。</p>}
  </div>
}
