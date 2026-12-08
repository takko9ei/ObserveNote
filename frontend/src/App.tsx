import { type FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, matchRoutes, Navigate, NavLink, useLocation, useNavigate, useParams, useRoutes, useSearchParams } from 'react-router-dom'
import { api, speciesGroups, type Observation, type ObservationSummary, type SpeciesSummary } from './api'
import ThemeSelect from './ThemeSelect'
import Dashboard from './Dashboard'
import YearReport from './YearReport'
import DataPage from './DataPage'
import { PhotoGallery, PhotoWall } from './PhotoPages'
import LocationPicker from './LocationPicker'
import SpeciesPicker from './SpeciesPicker'
import CoordinatePicker from './CoordinatePicker'
import { ObservationMap, useMapObservations } from './ObservationMap'
import { LifeList, TripList, TripRoute } from './TripPages'
import { Names, Status, formatDate, useRequest } from './recordView'

const tokyoDateTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo',
})

const tokyoCalendarDay = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Tokyo',
})

function useDuplicateCheck(query: string) {
  const [result, setResult] = useState<{ query: string; matches: ObservationSummary[] }>()
  const check = useRef<() => Promise<ObservationSummary[] | null>>(() => Promise.resolve([]))

  useEffect(() => {
    if (!query) return
    const controller = new AbortController()
    let pending: Promise<ObservationSummary[] | null> | undefined
    const run = () => {
      pending ??= api.duplicates(query, controller.signal).catch(() => []).then((matches) => {
        if (controller.signal.aborted) return null
        setResult({ query, matches })
        return matches
      })
      return pending
    }
    check.current = run
    const timer = window.setTimeout(run, 300)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query])

  return {
    matches: query && result?.query === query ? result.matches : [],
    checkNow: () => query ? check.current() : Promise.resolve([]),
  }
}

function ObservationList() {
  const [params, setParams] = useSearchParams()
  const filters = new URLSearchParams(params)
  filters.delete('page')
  const { q = '', location = '', group = '', date_from = '', date_to = '' } = Object.fromEntries(filters)
  const dateError = date_from && date_to && date_from > date_to
    ? '结束日期不能早于开始日期。' : ''
  function updateFilter(name: string, value: string) {
    const next = new URLSearchParams(params)
    next.delete('page')
    if (value) next.set(name, value)
    else next.delete(name)
    setParams(next, { replace: true })
  }
  const requestedPage = Number(params.get('page'))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  return (
    <>
      <div className="heading"><h1 tabIndex={-1}>观察记录</h1><Link className="button" to="/observations/new">新建观察</Link></div>
      <div className="fields">
        <label>关键词
          <input type="search" value={q} placeholder="搜索物种、地点或备注"
            onChange={(event) => updateFilter('q', event.target.value)} />
        </label>
        <LocationPicker type="search" value={location} placeholder="按地点名筛选"
          onChange={(value) => updateFilter('location', value)} />
        <label>类群
          <select value={group} onChange={(event) => updateFilter('group', event.target.value)}>
            <option value="">全部类群</option>
            {Object.entries(speciesGroups).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <fieldset className="date-range">
          <legend>观察日期（日本时间）</legend>
          <div className="fields">
            <label>开始日期<input type="date" value={date_from}
              onChange={(event) => updateFilter('date_from', event.target.value)} /></label>
            <label>结束日期<input type="date" value={date_to} aria-invalid={Boolean(dateError)}
              aria-describedby={dateError ? 'date-error' : undefined}
              onChange={(event) => updateFilter('date_to', event.target.value)} /></label>
          </div>
          {dateError && <p id="date-error" role="alert">{dateError}</p>}
        </fieldset>
      </div>
      {!dateError && <ObservationResults key={params.toString()} filters={filters} page={page} />}
    </>
  )
}

function ObservationResults({ filters, page }: { filters: URLSearchParams; page: number }) {
  const [request] = useState(() => () => api.observations(filters, page))
  const { data, error, retry } = useRequest(request)
  if (!data) return <Status error={error} retry={retry} />
  const pages = Math.max(1, Math.ceil(data.total / data.page_size))
  const pageUrl = (number: number) => {
    const next = new URLSearchParams(filters)
    next.set('page', String(number))
    return '?' + next
  }
  const filtered = [...filters.values()].some((value) => value.trim())
  return (
    <>
      {data.items.length ? <ul className="records">
        {data.items.map((item) => <li key={item.id}><Link to={`/observations/${item.id}`}>
          <Names species={item.species} />
          <span className="metadata"><time dateTime={item.observed_at}>{tokyoDateTime.format(new Date(item.observed_at))}</time>
            <span>{item.location_name}</span><span>{item.count} 个</span></span>
        </Link></li>)}
      </ul> : <p>{data.total ? '这一页没有观察记录。' : filtered ? '没有符合筛选条件的观察。' : '这里还没有观察记录。'}</p>}
      {(pages > 1 || page > 1) && <nav className="pagination" aria-label="观察分页">
        {page > 1 && <Link to={pageUrl(Math.min(page - 1, pages))}>上一页</Link>}
        <span>第 {page} 页，共 {pages} 页</span>
        {page < pages && <Link to={pageUrl(page + 1)}>下一页</Link>}
      </nav>}
    </>
  )
}

function groupName(group: string) {
  return speciesGroups[group as keyof typeof speciesGroups] ?? group
}

function SpeciesList() {
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const load = useCallback(() => api.species(query, group), [query, group])
  const { data, error, retry } = useRequest(load)
  return <>
    <h1 tabIndex={-1}>物种</h1>
    <div className="fields">
      <label>物种名称
        <input type="search" value={query} placeholder="搜索中文名、英文名、学名或日文名"
          onChange={(event) => setQuery(event.target.value)} />
      </label>
      <label>类群
        <select value={group} onChange={(event) => setGroup(event.target.value)}>
          <option value="">全部类群</option>
          {Object.entries(speciesGroups).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
    </div>
    {!data ? <Status error={error} retry={retry} /> : data.length
      ? <ul className="records">{data.map((species) =>
        <li key={species.id}><Link to={`/species/${species.id}`}>
          <Names species={species} />
          <span className="metadata"><span>{groupName(species.group)}</span>
            {species.name_ja && <span lang="ja">{species.name_ja}</span>}
            <span>观察 {species.observation_count} 次</span>
          </span>
        </Link></li>
      )}</ul>
      : <p>没有符合条件的物种。</p>}
  </>
}

function SpeciesDetail() {
  const { id = '' } = useParams()
  const load = useCallback(() => api.speciesDetail(id), [id])
  const { data, error, retry } = useRequest(load)
  if (!data) return <Status error={error} retry={retry} />

  const date = (value: string | null) =>
    value ? <time dateTime={value}>{formatDate.format(new Date(value))}</time> : '—'

  return <>
    <Link to="/species">返回物种列表</Link>
    <h1 tabIndex={-1}>{data.name_zh}</h1>
    <dl className="details">
      <dt>编号</dt><dd>{data.id}</dd>
      <dt>类群</dt><dd>{groupName(data.group)}</dd>
      <dt>英文名</dt><dd>{data.name_en}</dd>
      <dt>学名</dt><dd><i>{data.scientific_name}</i></dd>
      <dt>日文名</dt><dd lang="ja">{data.name_ja ?? '—'}</dd>
      <dt>来源</dt><dd>{data.is_custom ? '自定义' : '内置'}</dd>
      <dt>备注</dt><dd className="notes">{data.notes ?? '—'}</dd>
      <dt>首见日期</dt><dd>{date(data.first_observed_at)}</dd>
      <dt>最近日期</dt><dd>{date(data.last_observed_at)}</dd>
    </dl>
    <h2>观察记录（{data.observations.length}）</h2>
    {data.observations.length ? <ul className="records">
      {data.observations.map((item) => <li key={item.id}><Link to={`/observations/${item.id}`}>
        <strong>{item.location_name}</strong>
        <span className="metadata">{date(item.observed_at)}<span>{item.count} 个</span></span>
      </Link></li>)}
    </ul> : <p>该物种还没有观察记录。</p>}
  </>
}

function ObservationDetail({ id }: { id: string }) {
  const [load] = useState(() => () => api.observation(id))
  const { data, error, retry } = useRequest(load)
  const navigate = useNavigate()
  const { state } = useLocation()
  const [deleteError, setDeleteError] = useState('')
  const [busy, setBusy] = useState(false)

  async function remove() {
    if (!window.confirm('删除这条观察记录？')) return
    setBusy(true)
    setDeleteError('')
    try {
      await api.delete(id)
      navigate('/observations', { replace: true })
    } catch (reason) {
      setDeleteError((reason as Error).message)
      setBusy(false)
    }
  }

  if (!data) return <Status error={error} retry={retry} />
  return <>
    <Link to="/observations">返回观察列表</Link>
    <h1 tabIndex={-1}>观察详情</h1>
    <dl className="details">
      <dt>编号</dt><dd>{data.id}</dd>
      <dt>物种</dt><dd><Link to={`/species/${data.species.id}`}><Names species={data.species} /></Link></dd>
      <dt>日期时间</dt><dd><time dateTime={data.observed_at}>{formatDate.format(new Date(data.observed_at))}</time></dd>
      <dt>地点</dt><dd>{data.location_name}</dd>
      <dt>纬度</dt><dd>{data.latitude ?? '—'}</dd>
      <dt>经度</dt><dd>{data.longitude ?? '—'}</dd>
      <dt>数量</dt><dd>{data.count}</dd>
      <dt>备注</dt><dd className="notes">{data.notes ?? '—'}</dd>
      <dt>所属出行</dt><dd>{data.trip_id == null ? '—' : <Link to={`/trips/${data.trip_id}`}>{data.trip_id}</Link>}</dd>
    </dl>
    <div className="actions">
      <Link className="button" to={`/observations/${id}/edit`}>编辑</Link>
      <button className="danger" disabled={busy} onClick={remove}>删除观察</button>
    </div>
    {deleteError && <p role="alert">{deleteError}</p>}
    {state?.uploaded > 0 && <p role="status">已上传 {state.uploaded} 张照片。</p>}
    <PhotoGallery id={id} />
  </>
}

function localDateTime(value: Date) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 23)
}

function ObservationForm({ observation, initialTripId = '' }: { observation?: Observation; initialTripId?: string }) {
  const [tripId, setTripId] = useState(observation?.trip_id?.toString() ?? initialTripId)
  const { data: trips, error: tripError, retry: retryTrips } = useRequest(api.allTrips)
  const [selected, setSelected] = useState<SpeciesSummary | undefined>(observation?.species)
  const [failure, setFailure] = useState('')
  const [savedRecord, setSavedRecord] = useState(observation)
  const [files, setFiles] = useState<File[]>([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [observedAt, setObservedAt] = useState(() => localDateTime(observation ? new Date(observation.observed_at) : new Date()).slice(0, observation ? 23 : 16))
  const [locationName, setLocationName] = useState(observation?.location_name ?? '')
  const navigate = useNavigate()
  const timestamp = new Date(observedAt)
  const location = locationName.trim()
  let duplicateQuery = ''
  if (selected && location && Number.isFinite(timestamp.getTime())) {
    const params = new URLSearchParams({
      species_id: String(selected.id),
      observed_at: tokyoCalendarDay.format(timestamp) + 'T00:00:00+09:00',
      location_name: location,
    })
    if (savedRecord) params.set('observation_id', String(savedRecord.id))
    duplicateQuery = params.toString()
  }
  const { matches, checkNow } = useDuplicateCheck(duplicateQuery)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || busy) return
    const fields = new FormData(event.currentTarget)
    const coordinate = (name: string) => fields.get(name) === '' ? null : Number(fields.get(name))
    setBusy(true)
    setFailure('')
    try {
      const checked = await checkNow()
      if (!checked || (checked.length > 0 && matches.length === 0)) return
      const saved = await api.save({
        species_id: selected.id,
        observed_at: new Date(String(fields.get('observed_at'))).toISOString(),
        location_name: String(fields.get('location_name')),
        latitude: coordinate('latitude'),
        longitude: coordinate('longitude'),
        count: Number(fields.get('count')),
        notes: String(fields.get('notes')).trim() || null,
        trip_id: tripId ? Number(tripId) : null,
      }, savedRecord)
      const id = String(saved.id)
      setSavedRecord(saved)
      if (files.length) {
        setUploading(true)
        try {
          await api.uploadPhotos(id, files)
        } catch (reason) {
          throw new Error(`观察已保存，照片上传失败：${(reason as Error).message}`)
        } finally {
          setUploading(false)
        }
      }
      navigate(`/observations/${id}`, { replace: true, state: { uploaded: files.length } })
    } catch (reason) {
      setFailure((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const cancel = observation ? `/observations/${observation.id}` : initialTripId ? `/trips/${initialTripId}` : '/observations'
  return <>
    <Link to={cancel}>返回</Link>
    <h1 tabIndex={-1}>{observation ? '编辑观察' : '新建观察'}</h1>
    <SpeciesPicker selected={selected} onSelect={setSelected} />
    <form onSubmit={submit}>
      <div className="fields">
        <label>日期时间<input name="observed_at" type="datetime-local" step="0.001" value={observedAt} onChange={(event) => setObservedAt(event.target.value)} required /></label>
        <LocationPicker name="location_name" value={locationName} onChange={setLocationName}
          required pattern=".*\S.*" title="请输入地点名" />
      </div>
      <label>所属出行
        <select value={tripId} onChange={(event) => setTripId(event.target.value)}>
          <option value="">不属于任何出行</option>
          {tripId && !trips?.some((trip) => String(trip.id) === tripId) &&
            <option value={tripId}>{trips ? '所选出行已不存在' : `出行 #${tripId}`}</option>}
          {trips?.map((trip) => <option key={trip.id} value={trip.id}>{trip.title}（{trip.date}）</option>)}
        </select>
      </label>
      {!trips && <Status error={tripError ? `出行列表加载失败：${tripError}` : ''} retry={retryTrips} />}
      <CoordinatePicker latitude={observation?.latitude} longitude={observation?.longitude} />
      <label>数量<input name="count" type="number" min="1" step="1" defaultValue={observation?.count ?? 1} required /></label>
      <label>备注<textarea name="notes" rows={4} defaultValue={observation?.notes ?? ''} /></label>
      <label>添加照片
        <input type="file" multiple accept=".jpg,.jpeg,.png,.webp,.heic,.heif,image/heic,image/heif" disabled={busy}
          aria-describedby="photo-limits" onChange={(event) => setFiles(Array.from(event.target.files ?? []))} />
      </label>
      <small id="photo-limits">JPG、PNG、WebP 或 HEIC，单张最多 10 MB。保存观察时上传。</small>
      {uploading && <p role="status">正在上传 {files.length} 张照片…</p>}
      {failure && <p role="alert">{failure}</p>}
      {matches.length > 0 && <div className="duplicate-warning">
        <p role="alert"><strong>发现疑似重复记录</strong></p>
        <ul>
          {matches.map((record) => <li key={record.id}>
            <Link to={`/observations/${record.id}`}>
              <time dateTime={record.observed_at}>{tokyoDateTime.format(new Date(record.observed_at))}</time>
              {' · '}{record.location_name}{' · '}{record.count} 个
            </Link>
          </li>)}
        </ul>
      </div>}
      <div className="actions">
        <button disabled={busy || !selected}>{matches.length ? '仍要保存' : '保存观察'}</button>
        <Link to={cancel}>取消</Link>
      </div>
    </form>
  </>
}

function NewObservation() {
  const [params] = useSearchParams()
  const id = Number(params.get('trip_id'))
  const tripId = Number.isSafeInteger(id) && id > 0 ? String(id) : ''
  return <ObservationForm key={tripId} initialTripId={tripId} />
}

function EditObservation({ id }: { id: string }) {
  const [load] = useState(() => () => api.observation(id))
  const { data, error, retry } = useRequest(load)
  return data ? <ObservationForm observation={data} /> : <Status error={error} retry={retry} />
}

function ObservationRoute({ edit = false }: { edit?: boolean }) {
  const { id = '' } = useParams()
  return edit ? <EditObservation key={id} id={id} /> : <ObservationDetail key={id} id={id} />
}

function MapPage() {
  const { data, error, retry } = useMapObservations()
  return <>
    <h1 tabIndex={-1}>地图</h1>
    {data ? <ObservationMap observations={data} /> : <Status error={error} retry={retry} />}
  </>
}

export default function App() {
  const location = useLocation()
  const { pathname, search } = location
  const params = new URLSearchParams(search)
  const legacyFilters = ['q', 'location', 'group', 'date_from', 'date_to', 'page'].some((key) => params.has(key))
  const routes = [
    { path: '/', title: '统计', element: legacyFilters
      ? <Navigate replace to={'/observations' + search} /> : <Dashboard /> },
    { path: '/observations', title: '观察记录', element: <ObservationList /> },
    { path: '/map', title: '地图', element: <MapPage /> },
    { path: '/photos', title: '照片墙', element: <PhotoWall /> },
    { path: '/data', title: '数据', element: <DataPage /> },
    { path: '/reports/year', title: '年度报告', element: <YearReport /> },
    { path: '/species', title: '物种', element: <SpeciesList /> },
    { path: '/species/:id', title: '物种详情', element: <SpeciesDetail key={pathname} /> },
    { path: '/trips', title: '出行', element: <TripList /> },
    { path: '/trips/new', title: '新建出行', element: <TripRoute edit /> },
    { path: '/trips/:id', title: '出行详情', element: <TripRoute /> },
    { path: '/trips/:id/edit', title: '编辑出行', element: <TripRoute edit /> },
    { path: '/lifelist', title: '生命清单', element: <LifeList /> },
    { path: '/observations/new', title: '新建观察', element: <NewObservation /> },
    { path: '/observations/:id', title: '观察详情', element: <ObservationRoute /> },
    { path: '/observations/:id/edit', title: '编辑观察', element: <ObservationRoute edit /> },
    { path: '*', title: '页面不存在', element: <><h1 tabIndex={-1}>页面不存在</h1><Link to="/observations">返回观察列表</Link></> },
  ]
  const currentRoute = matchRoutes(routes, location)![0].route
  const legacyRedirect = currentRoute.path === '/' && legacyFilters
  const content = useRoutes(routes)
  const mainRef = useRef<HTMLElement>(null)
  const previousPathname = useRef(legacyRedirect ? '/observations' : pathname)
  const title = currentRoute.title
  const useSpeciesName = currentRoute.path === '/species/:id'

  useLayoutEffect(() => {
    if (legacyRedirect) return
    const main = mainRef.current!
    const shouldFocus = previousPathname.current !== pathname
    previousPathname.current = pathname
    document.title = `${title} · ObserveNote`
    if (!shouldFocus && !useSpeciesName) return

    function updateHeading() {
      const heading = main.querySelector('h1')
      if (!heading) return false
      const name = heading.textContent?.trim()
      if (useSpeciesName && name) document.title = `${name} · ObserveNote`
      if (shouldFocus) heading.focus({ preventScroll: true })
      return true
    }

    if (updateHeading()) return
    // Detail pages render their heading after the request completes.
    const observer = new MutationObserver(() => {
      if (updateHeading()) observer.disconnect()
    })
    observer.observe(main, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [legacyRedirect, pathname, title, useSpeciesName])

  return <>
    <header>
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault()
        mainRef.current?.focus()
      }}>跳到主要内容</a>
      <div className="topbar">
        <Link className="brand" to="/">ObserveNote</Link>
        <ThemeSelect />
        <nav aria-label="主导航"><NavLink to="/" end>统计</NavLink><NavLink to="/observations">观察</NavLink><NavLink to="/species">物种</NavLink><NavLink to="/map">地图</NavLink>
          <NavLink to="/photos">照片</NavLink><NavLink to="/trips">出行</NavLink><NavLink to="/lifelist">生命清单</NavLink>
          <NavLink to="/data">数据</NavLink><NavLink to="/reports/year">年度报告</NavLink>
        </nav>
      </div>
    </header>
    <main id="main-content" ref={mainRef} tabIndex={-1}>{content}</main>
  </>
}
