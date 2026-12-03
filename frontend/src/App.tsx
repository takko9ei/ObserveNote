import { type FormEvent, useEffect, useState } from 'react'
import { Link, NavLink, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, type Observation, type SpeciesSummary } from './api'

function useRequest<T>(load: () => Promise<T>) {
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

function Status({ error }: { error: string }) {
  return error ? <p role="alert">{error}</p> : <p role="status">加载中…</p>
}

function Names({ species }: { species: SpeciesSummary }) {
  return <><strong>{species.name_zh}</strong><span className="names">{species.name_en} · <i>{species.scientific_name}</i></span></>
}

function matches(species: SpeciesSummary, query: string) {
  return [species.name_zh, species.name_en, species.scientific_name]
    .some((name) => name.toLowerCase().includes(query.trim().toLowerCase()))
}

const formatDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

function ObservationList() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const requestedPage = Number(params.get('page'))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  return (
    <>
      <div className="heading"><h1>观察记录</h1><Link className="button" to="/observations/new">新建观察</Link></div>
      <label className="search">关键词
        <input type="search" value={q} placeholder="搜索物种、地点或备注"
          onChange={(event) => setParams(event.target.value ? { q: event.target.value } : {}, { replace: true })} />
      </label>
      <ObservationResults key={JSON.stringify([q, page])} q={q} page={page} />
    </>
  )
}

function ObservationResults({ q, page }: { q: string; page: number }) {
  const [request] = useState(() => () => api.observations(q, page))
  const { data, error } = useRequest(request)
  if (!data) return <Status error={error} />
  const pages = Math.max(1, Math.ceil(data.total / data.page_size))
  const pageUrl = (number: number) => '?' + new URLSearchParams({ q, page: String(number) })
  return (
    <>
      {data.items.length ? <ul className="records">
        {data.items.map((item) => <li key={item.id}><Link to={`/observations/${item.id}`}>
          <Names species={item.species} />
          <span className="metadata"><time dateTime={item.observed_at}>{formatDate.format(new Date(item.observed_at))}</time>
            <span>{item.location_name}</span><span>{item.count} 个</span></span>
        </Link></li>)}
      </ul> : <p>{q.trim() ? '没有符合关键词的观察。' : '这里还没有观察记录。'}</p>}
      {(pages > 1 || page > 1) && <nav className="pagination" aria-label="观察分页">
        {page > 1 && <Link to={pageUrl(Math.min(page - 1, pages))}>上一页</Link>}
        <span>第 {page} 页，共 {pages} 页</span>
        {page < pages && <Link to={pageUrl(page + 1)}>下一页</Link>}
      </nav>}
    </>
  )
}

function SpeciesList() {
  const { data, error } = useRequest(api.species)
  const [query, setQuery] = useState('')
  const filtered = data?.filter((species) => matches(species, query))
  return <>
    <h1>物种</h1>
    <label className="search">物种名称
      <input type="search" value={query} placeholder="搜索中文名、英文名或学名"
        onChange={(event) => setQuery(event.target.value)} />
    </label>
    {!filtered ? <Status error={error} /> : filtered.length
      ? <ul className="records">{filtered.map((species) =>
        <li key={species.id}><div><Names species={species} /></div></li>
      )}</ul>
      : <p>没有符合条件的物种。</p>}
  </>
}

function ObservationDetail({ id }: { id: string }) {
  const [load] = useState(() => () => api.observation(id))
  const { data, error } = useRequest(load)
  const navigate = useNavigate()
  const [deleteError, setDeleteError] = useState('')
  const [busy, setBusy] = useState(false)

  async function remove() {
    if (!window.confirm('删除这条观察记录？')) return
    setBusy(true)
    setDeleteError('')
    try {
      await api.delete(id)
      navigate('/', { replace: true })
    } catch (reason) {
      setDeleteError((reason as Error).message)
      setBusy(false)
    }
  }

  if (!data) return <Status error={error} />
  return <>
    <Link to="/">返回观察列表</Link>
    <h1>观察详情</h1>
    <dl className="details">
      <dt>编号</dt><dd>{data.id}</dd>
      <dt>物种</dt><dd><Names species={data.species} /></dd>
      <dt>日期时间</dt><dd><time dateTime={data.observed_at}>{formatDate.format(new Date(data.observed_at))}</time></dd>
      <dt>地点</dt><dd>{data.location_name}</dd>
      <dt>纬度</dt><dd>{data.latitude ?? '—'}</dd>
      <dt>经度</dt><dd>{data.longitude ?? '—'}</dd>
      <dt>数量</dt><dd>{data.count}</dd>
      <dt>备注</dt><dd className="notes">{data.notes ?? '—'}</dd>
      <dt>所属出行</dt><dd>{data.trip_id ?? '—'}</dd>
    </dl>
    <div className="actions">
      <Link className="button" to={`/observations/${id}/edit`}>编辑</Link>
      <button className="danger" disabled={busy} onClick={remove}>删除观察</button>
    </div>
    {deleteError && <p role="alert">{deleteError}</p>}
  </>
}

function localDateTime(value: Date) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 23)
}

function ObservationForm({ observation }: { observation?: Observation }) {
  const { data: species, error } = useRequest(api.species)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(observation?.species_id.toString() ?? '')
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [initialTime] = useState(() => localDateTime(observation ? new Date(observation.observed_at) : new Date()).slice(0, observation ? 23 : 16))
  const navigate = useNavigate()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const coordinate = (name: string) => fields.get(name) === '' ? null : Number(fields.get(name))
    setBusy(true)
    setFailure('')
    try {
      const saved = await api.save({
        species_id: Number(selected),
        observed_at: new Date(String(fields.get('observed_at'))).toISOString(),
        location_name: String(fields.get('location_name')),
        latitude: coordinate('latitude'),
        longitude: coordinate('longitude'),
        count: Number(fields.get('count')),
        notes: String(fields.get('notes')).trim() || null,
        trip_id: observation?.trip_id ?? null,
      }, observation?.id.toString())
      navigate(`/observations/${saved.id}`, { replace: true })
    } catch (reason) {
      setFailure((reason as Error).message)
      setBusy(false)
    }
  }

  const cancel = observation ? `/observations/${observation.id}` : '/'
  const filtered = species?.filter((item) => String(item.id) === selected || matches(item, query)) ?? []
  return <>
    <Link to={cancel}>返回</Link>
    <h1>{observation ? '编辑观察' : '新建观察'}</h1>
    {!species ? <Status error={error} /> : <form onSubmit={submit}>
      <label>搜索物种<input type="search" value={query} placeholder="输入中文名、英文名或学名"
        onChange={(event) => setQuery(event.target.value)} /></label>
      <label>物种
        <select required value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="" disabled>{filtered.length ? '请选择物种' : '没有匹配的物种'}</option>
          {filtered.map((item) => <option key={item.id} value={item.id}>
            {item.name_zh} · {item.name_en} · {item.scientific_name}
          </option>)}
        </select>
      </label>
      <div className="fields">
        <label>日期时间<input name="observed_at" type="datetime-local" step="0.001" defaultValue={initialTime} required /></label>
        <label>地点名<input name="location_name" defaultValue={observation?.location_name} required /></label>
        <label>纬度<input name="latitude" type="number" step="any" min="-90" max="90" defaultValue={observation?.latitude ?? ''} /></label>
        <label>经度<input name="longitude" type="number" step="any" min="-180" max="180" defaultValue={observation?.longitude ?? ''} /></label>
      </div>
      <label>数量<input name="count" type="number" min="1" step="1" defaultValue={observation?.count ?? 1} required /></label>
      <label>备注<textarea name="notes" rows={4} defaultValue={observation?.notes ?? ''} /></label>
      {failure && <p role="alert">{failure}</p>}
      <div className="actions"><button disabled={busy}>保存观察</button><Link to={cancel}>取消</Link></div>
    </form>}
  </>
}

function EditObservation({ id }: { id: string }) {
  const [load] = useState(() => () => api.observation(id))
  const { data, error } = useRequest(load)
  return data ? <ObservationForm observation={data} /> : <Status error={error} />
}

function ObservationRoute({ edit = false }: { edit?: boolean }) {
  const { id = '' } = useParams()
  return edit ? <EditObservation key={id} id={id} /> : <ObservationDetail key={id} id={id} />
}

export default function App() {
  const location = useLocation()
  return <>
    <header><div className="topbar">
      <Link className="brand" to="/">ObserveNote</Link>
      <nav aria-label="主导航"><NavLink to="/" className={({ isActive }) => isActive || location.pathname.startsWith('/observations/') ? 'active' : undefined}>观察</NavLink><NavLink to="/species">物种</NavLink></nav>
    </div></header>
    <main>
      <Routes>
        <Route path="/" element={<ObservationList />} />
        <Route path="/species" element={<SpeciesList />} />
        <Route path="/observations/new" element={<ObservationForm />} />
        <Route path="/observations/:id" element={<ObservationRoute />} />
        <Route path="/observations/:id/edit" element={<ObservationRoute edit />} />
        <Route path="*" element={<><h1>页面不存在</h1><Link to="/">返回观察列表</Link></>} />
      </Routes>
    </main>
  </>
}
