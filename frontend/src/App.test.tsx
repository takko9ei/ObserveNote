import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

test('creates and selects a custom species after an empty search', async () => {
  const custom = {
    group: 'insect', name_zh: '测试蝶', name_en: 'Test butterfly',
    scientific_name: 'Papilio exemplaris', name_ja: null, notes: null,
  }
  const fetch = vi.fn().mockResolvedValueOnce(json({ items: [], total: 0, page_size: 100 }))
    .mockResolvedValueOnce(json([]))
    .mockResolvedValueOnce(json({ ...custom, id: 252, is_custom: true }))
    .mockResolvedValueOnce(json({ id: 4 }))
    .mockResolvedValueOnce(json({
      id: 4, species: { ...custom, id: 252 }, species_id: 252,
      observed_at: '2026-12-03T00:00:00Z', location_name: '上野公园', count: 1,
    }))
    .mockResolvedValueOnce(json([]))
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
  expect(JSON.parse(saved?.[1].body)).toMatchObject({ species_id: 252, latitude: null, longitude: null })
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
  await waitFor(() => expect(fetch).toHaveBeenLastCalledWith('/api/observations?q=sparrow&page=1&location=Ueno', undefined))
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
