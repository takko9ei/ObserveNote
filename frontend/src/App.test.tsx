import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'
import { type SpeciesListItem } from './api'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

test('renders the observation list page and navigation', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ items: [], total: 0, page: 1, page_size: 20 }),
  }))

  render(<MemoryRouter initialEntries={['/observations']}><App /></MemoryRouter>)

  expect(screen.getByRole('heading', { name: '观察记录' })).toBeTruthy()
  expect(screen.getByRole('link', { name: '物种' }).getAttribute('href')).toBe('/species')
  expect(screen.getByRole('link', { name: '新建观察' }).getAttribute('href')).toBe('/observations/new')
  expect(await screen.findByText('这里还没有观察记录。')).toBeTruthy()
})

const sparrow: SpeciesListItem = {
  id: 1, name_zh: '麻雀', name_en: 'Eurasian Tree Sparrow',
  scientific_name: 'Passer montanus', name_ja: 'スズメ',
  group: 'bird', notes: '种子备注', is_custom: false, observation_count: 2,
}

function json(data: unknown) {
  return { ok: true, json: async () => data }
}

function renderPage(path: string) {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

test('sets route titles and focuses headings only after pathname navigation', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => json(
    url.startsWith('/api/observations?') ? { items: [], total: 0, page: 1, page_size: 20 } : [],
  )))
  renderPage('/observations')

  expect(document.title).toBe('观察记录 · ObserveNote')
  expect(document.activeElement).toBe(document.body)

  const search = screen.getByRole('searchbox', { name: '关键词' })
  search.focus()
  fireEvent.change(search, { target: { value: '麻雀' } })
  expect(document.activeElement).toBe(search)

  for (const name of ['地图', '物种']) {
    const link = screen.getByRole('link', { name })
    link.focus()
    fireEvent.click(link)
    expect(document.title).toBe(`${name} · ObserveNote`)
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name }))
  }
  await screen.findByText('没有符合条件的物种。')
})

test('focuses the species detail heading when its name loads', async () => {
  let resolveDetail!: (response: ReturnType<typeof json>) => void
  const detail = new Promise<ReturnType<typeof json>>((resolve) => { resolveDetail = resolve })
  vi.stubGlobal('fetch', vi.fn((url: string) =>
    url === '/api/species/1' ? detail : Promise.resolve(json([sparrow]))))
  renderPage('/species')

  fireEvent.click(await screen.findByRole('link', { name: /麻雀/ }))
  expect(document.title).toBe('物种详情 · ObserveNote')

  resolveDetail(json({ ...sparrow, first_observed_at: null, last_observed_at: null, observations: [] }))
  const heading = await screen.findByRole('heading', { level: 1, name: '麻雀' })
  expect(document.title).toBe('麻雀 · ObserveNote')
  expect(document.activeElement).toBe(heading)
})

test('the first header link skips directly to main', () => {
  renderPage('/missing')

  const skipLink = screen.getByRole('link', { name: '跳到主要内容' })
  const main = screen.getByRole('main')
  expect(screen.getByRole('banner').firstElementChild).toBe(skipLink)
  expect(skipLink.getAttribute('href')).toBe(`#${main.id}`)
  skipLink.focus()
  fireEvent.click(skipLink)
  expect(document.activeElement).toBe(main)
})

test('searches Japanese names for suggestions and selects a species', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(json({ items: [], total: 0, page_size: 100 }))
    .mockResolvedValue(json([sparrow]))
  vi.stubGlobal('fetch', fetch)
  renderPage('/observations/new')

  const search = screen.getByRole<HTMLInputElement>('searchbox', { name: '搜索物种' })
  fireEvent.change(search, { target: { value: 'スズメ' } })
  fireEvent.click(await screen.findByRole('button', { name: /麻雀.*スズメ/ }))
  expect(fetch).toHaveBeenCalledWith('/api/species?q=%E3%82%B9%E3%82%BA%E3%83%A1&group=&limit=12', undefined)
  expect(search.value).toBe('麻雀')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存观察' }).disabled).toBe(false)
})

test('Escape closes species suggestions and returns focus from a candidate to the search input', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ items: [], total: 0, page_size: 100 }))
    .mockResolvedValue(json([sparrow])))
  renderPage('/observations/new')

  const search = screen.getByRole('searchbox', { name: '搜索物种' })
  act(() => search.focus())
  fireEvent.change(search, { target: { value: '麻雀' } })
  const candidate = await screen.findByRole('button', { name: /麻雀.*スズメ/ })
  expect(screen.getByRole('list', { name: '候选物种' })).toContain(candidate)
  // jsdom does not move focus on Tab, so focus its destination directly.
  act(() => candidate.focus())
  expect(document.activeElement).toBe(candidate)

  fireEvent.keyDown(candidate, { key: 'Escape' })

  expect(screen.queryByRole('list', { name: '候选物种' })).toBeNull()
  expect(document.activeElement).toBe(search)
})

test('creates and selects a custom species after an empty search', async () => {
  const custom = {
    group: 'insect', name_zh: '测试蝶', name_en: 'Test butterfly',
    scientific_name: 'Papilio exemplaris', name_ja: null, notes: null,
  }
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/trips?')) return json({ items: [], total: 0, page_size: 100 })
    if (url === '/api/species') return json({ ...custom, id: 252, is_custom: true })
    if (url === '/api/observations' && init?.method === 'POST') return json({ id: 4 })
    if (url === '/api/observations/4') return json({
      id: 4, species: { ...custom, id: 252 }, species_id: 252,
      observed_at: '2026-12-03T00:00:00Z', location_name: '上野公园', count: 1,
    })
    return json([])
  })
  vi.stubGlobal('fetch', fetch)
  renderPage('/observations/new')

  const search = screen.getByRole<HTMLInputElement>('searchbox', { name: '搜索物种' })
  fireEvent.change(search, { target: { value: '测试蝶' } })
  fireEvent.click(await screen.findByRole('button', { name: '新建自定义物种' }))
  fireEvent.change(screen.getByLabelText('类群'), { target: { value: custom.group } })
  for (const [label, value] of [['中文名', custom.name_zh], ['英文名', custom.name_en], ['学名', custom.scientific_name]]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  fireEvent.click(screen.getByRole('button', { name: '创建并选中' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: '创建并选中' })).toBeNull())
  expect(search.value).toBe(custom.name_zh)
  expect(fetch).toHaveBeenCalledWith('/api/species', expect.objectContaining({
    method: 'POST', body: JSON.stringify(custom),
  }))

  fireEvent.change(screen.getByLabelText('地点名'), { target: { value: '上野公园' } })
  fireEvent.click(screen.getByRole('button', { name: '保存观察' }))
  expect(await screen.findByRole('heading', { name: '观察详情' })).toBeTruthy()
  const saved = fetch.mock.calls.find(([url]) => url === '/api/observations')
  expect(JSON.parse(saved?.[1]?.body as string)).toMatchObject({ species_id: 252, latitude: null, longitude: null })
})

test('filters the species list and opens a species with its observations and dates', async () => {
  const first = '2026-12-02T23:30:00Z'
  const last = '2026-12-04T00:00:00Z'
  const fetch = vi.fn().mockImplementation((url: string) => {
    if (url === '/api/species/1') return Promise.resolve(json({
      ...sparrow, first_observed_at: first, last_observed_at: last,
      observations: [
        { id: 3, observed_at: last, location_name: '代代木公园', count: 5 },
        { id: 2, observed_at: first, location_name: '上野公园', count: 3 },
      ],
    }))
    return Promise.resolve(json(url.includes('group=bird') ? [sparrow] : []))
  })
  vi.stubGlobal('fetch', fetch)
  renderPage('/species')

  fireEvent.change(screen.getByLabelText('类群'), { target: { value: 'bird' } })
  fireEvent.change(screen.getByLabelText('物种名称'), { target: { value: 'スズメ' } })
  const link = await screen.findByRole('link', { name: /麻雀.*Eurasian Tree Sparrow.*Passer montanus.*スズメ.*观察 2 次/ })
  expect(fetch).toHaveBeenCalledWith('/api/species?q=%E3%82%B9%E3%82%BA%E3%83%A1&group=bird', undefined)
  fireEvent.click(link)
  expect(await screen.findByRole('heading', { name: '麻雀' })).toBeTruthy()
  expect(screen.getByText('首见日期').nextElementSibling?.querySelector('time')?.dateTime).toBe(first)
  expect(screen.getByText('最近日期').nextElementSibling?.querySelector('time')?.dateTime).toBe(last)
  expect(screen.getByRole('link', { name: /代代木公园.*5 个/ }).getAttribute('href')).toBe('/observations/3')
  expect(screen.getByRole('link', { name: /上野公园.*3 个/ }).getAttribute('href')).toBe('/observations/2')
})

test('combines all observation filters and preserves them through pagination', async () => {
  const fetch = vi.fn().mockResolvedValue(json({ items: [], total: 40, page: 1, page_size: 20 }))
  vi.stubGlobal('fetch', fetch)
  renderPage('/?q=sparrow&page=2')

  fireEvent.change(screen.getByLabelText('地点名'), { target: { value: 'Ueno' } })
  expect(screen.getByRole<HTMLInputElement>('searchbox', { name: '关键词' }).value).toBe('sparrow')
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/observations?q=sparrow&page=1&location=Ueno', undefined))
  fireEvent.change(screen.getByLabelText('关键词'), { target: { value: 'bird' } })
  fireEvent.change(screen.getByLabelText('类群'), { target: { value: 'bird' } })
  fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2026-06-01' } })
  fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-06-30' } })
  const next = await screen.findByRole('link', { name: '下一页' })
  const rest = 'location=Ueno&group=bird&date_from=2026-06-01&date_to=2026-06-30'
  expect(next.getAttribute('href')).toBe('/observations?q=bird&' + rest + '&page=2')
  fireEvent.click(next)
  await waitFor(() => expect(fetch).toHaveBeenLastCalledWith('/api/observations?q=bird&page=2&' + rest, undefined))
})

test('shows inverted date ranges beside the date controls and skips the request', async () => {
  const fetch = vi.fn().mockResolvedValue(json({ items: [], total: 0, page: 1, page_size: 20 }))
  vi.stubGlobal('fetch', fetch)
  renderPage('/observations?date_from=2026-06-03&date_to=2026-06-01')
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', '结束日期不能早于开始日期。')
  expect(screen.getByLabelText('结束日期').getAttribute('aria-invalid')).toBe('true')
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-06-03' } })
  expect(await screen.findByText('没有符合筛选条件的观察。')).toBeTruthy()
})

test.each(['/observations', '/species', '/trips', '/lifelist', '/photos', '/map', '/'])(
  'shows an API error in %s', async (path) => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    renderPage(path)
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '无法连接服务器，请检查网络后重试。')
  },
)

const duplicate = {
  id: 4, observed_at: '2026-12-02T23:30:00Z', location_name: '上野公园', count: 3,
}

test.each([
  ['/observations', '/api/observations?q=&page=1', '上野公园'],
  ['/map', '/api/observations?page=1&page_size=100', '还没有带经纬度的观察记录。'],
])('retries a failed load in %s and renders the result', async (path, endpoint, recoveredText) => {
  const fetch = vi.fn()
    .mockResolvedValueOnce({ ...json(null), ok: false, status: 404 })
    .mockResolvedValueOnce(json({
      items: [{ ...duplicate, species: sparrow, latitude: null, longitude: null }],
      total: 1, page: 1, page_size: 100,
    }))
  vi.stubGlobal('fetch', fetch)
  renderPage(path)
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', '请求失败（404），请稍后重试。')
  expect(fetch).toHaveBeenCalledTimes(1)

  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(await screen.findByText(recoveredText)).toBeTruthy()
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([endpoint, endpoint])
  expect(screen.queryByRole('alert')).toBeNull()
})

test('retries the current species search after its query changes', async () => {
  const failure = { ...json(null), ok: false, status: 404 }
  const fetch = vi.fn()
    .mockResolvedValueOnce(failure)
    .mockResolvedValueOnce(failure)
    .mockResolvedValueOnce(json([sparrow]))
  vi.stubGlobal('fetch', fetch)
  renderPage('/species')
  await screen.findByRole('alert')
  fireEvent.change(screen.getByRole('searchbox', { name: '物种名称' }), { target: { value: 'Passer' } })
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(await screen.findByText('麻雀')).toBeTruthy()
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/species?q=&group=', '/api/species?q=Passer&group=', '/api/species?q=Passer&group=',
  ])
})

function mockDuplicateCheck(
  matches: typeof duplicate[],
  locations = (_keyword: string) => json([]),
) {
  const observation = { ...duplicate, species: sparrow, species_id: sparrow.id, version: 'initial-version' }
  const lookup = vi.fn((_params: URLSearchParams) => json(matches))
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/locations?')) return locations(new URLSearchParams(url.split('?')[1]).get('q') ?? '')
    if (url.startsWith('/api/observations/duplicates?')) return lookup(new URLSearchParams(url.split('?')[1]))
    if (url.startsWith('/api/species?')) return json([sparrow])
    if (url.startsWith('/api/trips?')) return json({ items: [], total: 0, page_size: 100 })
    if (url === '/api/observations/4/photos') return json([])
    if (url === '/api/observations/4' || init?.method === 'POST') return json(observation)
    return json({ items: [], total: 0, page_size: 20 })
  })
  vi.stubGlobal('fetch', fetch)
  return { fetch, lookup }
}

async function selectSparrow() {
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索物种' }), { target: { value: '麻雀' } })
  fireEvent.click(await screen.findByRole('button', { name: /麻雀/ }))
}

test('warns about matching observations and saves only after confirmation', async () => {
  const { fetch, lookup } = mockDuplicateCheck([duplicate])
  renderPage('/observations/new')
  await selectSparrow()
  const place = screen.getByLabelText('地点名')
  fireEvent.change(place, { target: { value: '上野' } })
  fireEvent.change(place, { target: { value: ' 上野公园 ' } })
  expect(lookup).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: '保存观察' }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('发现疑似重复记录'))
  const link = screen.getByRole('link', { name: /2026.*上野公园.*3 个/ })
  expect(link.getAttribute('href')).toBe('/observations/4')
  expect(screen.getByRole('link', { name: '取消' }).getAttribute('href')).toBe('/observations')
  expect(lookup).toHaveBeenCalledTimes(1)
  expect(lookup.mock.calls[0][0].get('location_name')).toBe('上野公园')
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)

  fireEvent.click(screen.getByRole('button', { name: '仍要保存' }))
  await screen.findByRole('heading', { name: '观察详情' })
  expect(lookup).toHaveBeenCalledTimes(1)
})

test('debounces checks and keeps ordinary save available when no observation matches', async () => {
  const { lookup } = mockDuplicateCheck([])
  renderPage('/observations/new')
  await selectSparrow()
  const date = screen.getByLabelText('日期时间')
  fireEvent.change(date, { target: { value: '' } })
  fireEvent.change(screen.getByLabelText('地点名'), { target: { value: '上野' } })
  expect(lookup).not.toHaveBeenCalled()
  fireEvent.change(date, { target: { value: '2026-12-03T00:30' } })
  fireEvent.change(screen.getByLabelText('地点名'), { target: { value: '上野公园' } })
  await waitFor(() => expect(lookup).toHaveBeenCalledTimes(1))
  expect(lookup.mock.calls[0][0].get('location_name')).toBe('上野公园')
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '保存观察' }))
  await screen.findByRole('heading', { name: '观察详情' })
  expect(lookup).toHaveBeenCalledTimes(1)
})

test('excludes the current observation from the edit form check', async () => {
  const { lookup } = mockDuplicateCheck([])
  renderPage('/observations/4/edit')
  await waitFor(() => expect(lookup).toHaveBeenCalledTimes(1))
  const params = lookup.mock.calls[0][0]
  expect(params.get('observation_id')).toBe('4')
  expect(params.get('observed_at')).toBe('2026-12-03T00:00:00+09:00')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('selects a common location on the observation list and updates the filter', async () => {
  const locations = vi.fn(() => json([{ location_name: '上野公园', observation_count: 2 }]))
  const { fetch } = mockDuplicateCheck([], locations)
  renderPage('/observations?page=2')

  const place = screen.getByRole<HTMLInputElement>('searchbox', { name: '地点名' })
  fireEvent.focus(place)
  const candidate = await screen.findByRole('button', { name: '上野公园' })
  expect(locations).toHaveBeenCalledWith('')
  fireEvent.click(candidate)
  expect(place.value).toBe('上野公园')
  expect(screen.queryByRole('list', { name: '候选地点' })).toBeNull()
  await waitFor(() => expect(fetch).toHaveBeenCalledWith(
    '/api/observations?' + new URLSearchParams({ q: '', page: '1', location: '上野公园' }), undefined,
  ))
})

test('shows a location suggestion error and recovers as the user keeps typing', async () => {
  const locations = vi.fn()
    .mockImplementationOnce(() => { throw new TypeError('Failed to fetch') })
    .mockReturnValueOnce(json([{ location_name: '上野公园', observation_count: 2 }]))
  mockDuplicateCheck([], locations)
  renderPage('/observations')

  const place = screen.getByRole<HTMLInputElement>('searchbox', { name: '地点名' })
  fireEvent.change(place, { target: { value: '上' } })
  const alert = await screen.findByRole('alert')
  expect(alert.closest('.picker-suggestions')).toBeTruthy()
  expect(alert.textContent).toBe('无法连接服务器，请检查网络后重试。')
  expect(place.value).toBe('上')

  fireEvent.change(place, { target: { value: '上野' } })
  expect(await screen.findByRole('button', { name: '上野公园' })).toBeTruthy()
  expect(locations.mock.calls).toEqual([['上'], ['上野']])
  expect(screen.queryByRole('alert')).toBeNull()
})

test('searches for a location in the edit form and saves the selection', async () => {
  const locations = vi.fn(() => json([{ location_name: '代代木公园', observation_count: 1 }]))
  const { fetch } = mockDuplicateCheck([], locations)
  renderPage('/observations/4/edit')

  const place = await screen.findByLabelText<HTMLInputElement>('地点名')
  fireEvent.change(place, { target: { value: '代代木' } })
  fireEvent.click(await screen.findByRole('button', { name: '代代木公园' }))
  expect(locations).toHaveBeenCalledWith('代代木')
  expect(place.value).toBe('代代木公园')
  fireEvent.click(screen.getByRole('button', { name: '保存观察' }))
  await screen.findByRole('heading', { name: '观察详情' })
  const saved = fetch.mock.calls.find(([, init]) => init?.method === 'PUT')
  expect(JSON.parse(saved?.[1]?.body as string)).toMatchObject({ location_name: '代代木公园' })
})

test('shows a stale edit conflict and keeps the unsaved form open', async () => {
  const { fetch } = mockDuplicateCheck([])
  const handleFetch = fetch.getMockImplementation()!
  const detail = '这条观察已被其他编辑修改。请先复制未保存的内容，再刷新页面查看最新版本。'
  fetch.mockImplementation(async (url, init) => {
    if (url === '/api/observations/4' && init?.method === 'PUT') {
      return { ok: false, status: 409, json: async () => ({ detail }) }
    }
    return handleFetch(url, init)
  })
  renderPage('/observations/4/edit')

  const notes = await screen.findByLabelText<HTMLTextAreaElement>('备注')
  fireEvent.change(notes, { target: { value: '尚未保存的备注' } })
  fireEvent.click(screen.getByRole('button', { name: '保存观察' }))

  expect((await screen.findByRole('alert')).textContent).toBe(detail)
  expect(notes.value).toBe('尚未保存的备注')
  expect(screen.getByRole('heading', { name: '编辑观察' })).toBeTruthy()
  const saved = fetch.mock.calls.find(([, init]) => init?.method === 'PUT')
  expect(JSON.parse(saved?.[1]?.body as string)).toMatchObject({
    notes: '尚未保存的备注', version: 'initial-version',
  })
})

test('saves a new location even when the library returns no candidates', async () => {
  const locations = vi.fn(() => json([]))
  const { fetch } = mockDuplicateCheck([], locations)
  renderPage('/observations/new')
  await selectSparrow()

  fireEvent.change(screen.getByLabelText('地点名'), { target: { value: '新地点' } })
  await waitFor(() => expect(locations).toHaveBeenCalledWith('新地点'))
  expect(screen.queryByRole('list', { name: '候选地点' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '保存观察' }))
  await screen.findByRole('heading', { name: '观察详情' })
  const saved = fetch.mock.calls.find(([, init]) => init?.method === 'POST')
  expect(JSON.parse(saved?.[1]?.body as string)).toMatchObject({ location_name: '新地点' })
})
