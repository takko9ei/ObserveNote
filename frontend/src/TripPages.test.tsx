import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'

const trip = { id: 7, title: '上野观鸟', date: '2026-12-03', location_name: '上野公园', notes: '上午' }
const species = { id: 3, name_zh: '麻雀', name_en: 'Tree Sparrow', scientific_name: 'Passer montanus', group: 'bird' }
const observation = {
  id: 4, species, species_id: species.id, observed_at: '2026-12-03T01:00:00Z',
  location_name: '池边', count: 2, trip_id: trip.id, notes: null, latitude: null, longitude: null,
}

const json = (data: unknown) => Response.json(data)

function open(path: string) {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('creates and edits a trip, then confirms deletion from its detail', async () => {
  let current = { ...trip }
  let exists = false
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/trips?')) {
      return json({ items: exists ? [{ ...current, observation_count: 0 }] : [], total: Number(exists), page_size: 20 })
    }
    if (init?.method === 'POST' || init?.method === 'PUT') {
      exists = true
      current = { ...current, ...JSON.parse(String(init.body)) }
      return json(current)
    }
    if (init?.method === 'DELETE') {
      exists = false
      return new Response(null, { status: 204 })
    }
    return json({ ...current, observations: [] })
  })
  vi.stubGlobal('fetch', fetch)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  open('/trips')
  expect(screen.getByRole('link', { name: '出行' }).getAttribute('href')).toBe('/trips')
  expect(await screen.findByText('还没有出行记录。')).toBeTruthy()
  fireEvent.click(screen.getByRole('link', { name: '新建出行' }))
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: trip.title } })
  fireEvent.change(screen.getByLabelText('日期'), { target: { value: trip.date } })
  fireEvent.change(screen.getByLabelText('地点名'), { target: { value: trip.location_name } })
  fireEvent.click(screen.getByRole('button', { name: '保存出行' }))
  expect(await screen.findByRole('heading', { name: trip.title })).toBeTruthy()
  expect(fetch).toHaveBeenCalledWith('/api/trips', expect.objectContaining({ method: 'POST' }))

  fireEvent.click(screen.getByRole('link', { name: '返回出行列表' }))
  fireEvent.click(await screen.findByRole('link', { name: /上野观鸟.*2026-12-03.*上野公园.*0 条观察/ }))
  await screen.findByRole('heading', { name: trip.title })
  fireEvent.click(screen.getByRole('link', { name: '编辑出行' }))
  const title = await screen.findByLabelText<HTMLInputElement>('名称')
  expect(title.value).toBe(trip.title)
  fireEvent.change(title, { target: { value: '晨间观鸟' } })
  fireEvent.click(screen.getByRole('button', { name: '保存出行' }))
  expect(await screen.findByRole('heading', { name: '晨间观鸟' })).toBeTruthy()
  expect(fetch).toHaveBeenCalledWith('/api/trips/7', expect.objectContaining({ method: 'PUT' }))
  const remove = screen.getByRole('button', { name: '删除出行' })
  fireEvent.click(remove)
  expect(fetch).not.toHaveBeenCalledWith('/api/trips/7', expect.objectContaining({ method: 'DELETE' }))
  fireEvent.click(remove)
  expect(await screen.findByText('还没有出行记录。')).toBeTruthy()
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenCalledWith('/api/trips/7', { method: 'DELETE' })
})

test('shows the checklist and saves the default and cleared trip on observation forms', async () => {
  let saved = { ...observation, trip_id: trip.id as number | null }
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/trips/7') return json({ ...trip, observations: [observation] })
    if (url === '/api/observations/4/photos') return json([])
    if (url === '/api/trips?page=1&page_size=100') return json({ items: [trip], total: 101, page_size: 100 })
    if (url === '/api/trips?page=2&page_size=100') return json({ items: [{ ...trip, id: 8, title: '河边' }], total: 101, page_size: 100 })
    if (url.startsWith('/api/observations/duplicates?')) return json([])
    if (url.startsWith('/api/species?')) return json([species])
    if (init?.body) saved = { ...saved, ...JSON.parse(String(init.body)) }
    return json(saved)
  })
  vi.stubGlobal('fetch', fetch)
  open('/trips/7')
  const entry = await screen.findByRole('link', { name: /麻雀.*Passer montanus.*池边.*2 个/ })
  expect(entry.getAttribute('href')).toBe('/observations/4')
  fireEvent.click(screen.getByRole('link', { name: '新建观察' }))
  await screen.findByRole('option', { name: /^河边/ })
  expect(screen.getByLabelText<HTMLSelectElement>('所属出行').value).toBe('7')
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索物种' }), { target: { value: '麻雀' } })
  fireEvent.click(await screen.findByRole('button', { name: /麻雀/ }))
  fireEvent.change(screen.getByLabelText('地点名'), { target: { value: '池边' } })
  fireEvent.click(screen.getByRole('button', { name: '保存观察' }))
  fireEvent.click(await screen.findByRole('link', { name: '编辑' }))
  expect(JSON.parse(String(fetch.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body)).trip_id).toBe(7)
  const select = await screen.findByLabelText<HTMLSelectElement>('所属出行')
  expect(select.value).toBe('7')
  fireEvent.change(select, { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: '保存观察' }))
  expect(await screen.findByRole('heading', { name: '观察详情' })).toBeTruthy()
  expect(saved.trip_id).toBeNull()
})

test('links life list species to their detail and displays dates and observation count', async () => {
  const first = '2026-12-01T08:00:00Z'
  const last = '2026-12-03T08:00:00Z'
  const summary = { ...species, first_observed_at: first, last_observed_at: last, observation_count: 5 }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/lifelist'
    ? json([summary])
    : json({ ...summary, observations: [] })))
  open('/lifelist')
  const link = await screen.findByRole('link', { name: /麻雀.*Tree Sparrow.*Passer montanus/ })
  const cells = within(screen.getAllByRole('row')[1]).getAllByRole('cell')
  expect(cells[0].querySelector('time')?.dateTime).toBe(first)
  expect(cells[1].textContent).toBe('5')
  expect(cells[2].querySelector('time')?.dateTime).toBe(last)
  fireEvent.click(link)
  expect(await screen.findByRole('heading', { name: '麻雀' })).toBeTruthy()
})

test.each([
  {
    path: '/trips/7', title: trip.title, data: { ...trip, observations: [observation] },
    content: '.trip-checklist .records li', screenOnly: '新建观察',
  },
  {
    path: '/lifelist', title: '生命清单',
    data: [{ ...species, first_observed_at: observation.observed_at, last_observed_at: observation.observed_at, observation_count: 1 }],
    content: '.life-list tbody tr', screenOnly: '最近日期',
  },
])('prints the loaded checklist at $path', async ({ path, title, data, content, screenOnly }) => {
  vi.stubGlobal('fetch', vi.fn(async () => json(data)))
  const print = vi.spyOn(window, 'print').mockImplementation(() => {})
  open(path)

  const button = await screen.findByRole('button', { name: '打印' })
  const checklist = button.closest('.print-checklist')
  expect(checklist?.querySelector('h1')?.textContent).toBe(title)
  expect(checklist?.querySelector('.print-date time')?.textContent).toBeTruthy()
  expect(checklist?.querySelector(content)?.textContent).toContain(species.name_zh)
  expect(screen.getByText(screenOnly).classList.contains('no-print')).toBe(true)
  expect(button.classList.contains('no-print')).toBe(true)
  fireEvent.click(button)
  expect(print).toHaveBeenCalledTimes(1)
})
