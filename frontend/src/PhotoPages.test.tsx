import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'
import { type Observation, type Photo } from './api'

const observation: Observation = {
  version: 'initial-version',
  id: 4, species_id: 1, observed_at: '2026-12-03T00:00:00Z', location_name: '上野公园',
  species: { id: 1, name_zh: '麻雀', name_en: 'Eurasian Tree Sparrow', scientific_name: 'Passer montanus', group: 'bird' },
  count: 1, notes: null, latitude: null, longitude: null, trip_id: null,
}
const photo: Photo = {
  id: 8, observation_id: 4, file_url: '/uploads/bird.png', thumb_url: '/uploads/thumbs/bird.webp', caption: '池边',
}
const json = (data: unknown) => ({ ok: true, json: async () => data })

function open(path: string) {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('shows a thumbnail, opens the original, edits the caption and confirms deletion', async () => {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/observations/4/photos') return json([photo])
    if (init?.method === 'PATCH') return json({ ...photo, caption: '树上' })
    if (init?.method === 'DELETE') return { ok: true, status: 204 }
    return json(observation)
  })
  vi.stubGlobal('fetch', fetch)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  open('/observations/4')

  const original = await screen.findByRole('link', { name: '在新标签页查看原图' })
  expect(original.getAttribute('href')).toBe(photo.file_url)
  expect(original.getAttribute('target')).toBe('_blank')
  expect(screen.getByRole('img', { name: photo.caption! }).getAttribute('src')).toBe(photo.thumb_url)
  fireEvent.change(screen.getByLabelText('照片说明'), { target: { value: '树上' } })
  fireEvent.click(screen.getByRole('button', { name: '保存说明' }))
  await screen.findByText('说明已保存。')
  expect(fetch).toHaveBeenCalledWith('/api/photos/8', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ caption: '树上' }),
  }))
  expect(screen.getByRole('img', { name: '树上' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '删除照片' }))
  expect(fetch).not.toHaveBeenCalledWith('/api/photos/8', { method: 'DELETE' })
  fireEvent.click(screen.getByRole('button', { name: '删除照片' }))
  await screen.findByText('这条观察还没有照片。')
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenCalledWith('/api/photos/8', { method: 'DELETE' })
})

test.each(['new', '4/edit'])('uploads multiple files from %s and can retry without creating a second observation', async (route) => {
  let uploads = 0
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/trips?')) return json({ items: [], total: 0, page_size: 100 })
    if (url.startsWith('/api/observations/duplicates?')) return json([])
    if (url.startsWith('/api/species?')) return json([observation.species])
    if (url === '/api/observations/4/photos') {
      if (!init) return json([photo])
      if (++uploads === 1) return { ok: false, json: async () => ({ detail: '测试上传失败' }) }
      return json([photo, { ...photo, id: 9 }])
    }
    if (init?.method === 'POST' || init?.method === 'PUT') {
      return json({ ...observation, version: 'saved-version' })
    }
    return json(observation)
  })
  vi.stubGlobal('fetch', fetch)
  open('/observations/' + route)

  if (route === 'new') {
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索物种' }), { target: { value: '麻雀' } })
    fireEvent.click(await screen.findByRole('button', { name: /麻雀/ }))
    fireEvent.change(screen.getByLabelText('地点名'), { target: { value: observation.location_name } })
  }
  const input = await screen.findByLabelText<HTMLInputElement>('添加照片')
  expect(input.multiple).toBe(true)
  const files = [new File(['first'], 'one.png'), new File(['second'], 'two.webp')]
  fireEvent.change(input, { target: { files } })
  fireEvent.click(screen.getByRole('button', { name: '保存观察' }))
  await screen.findByText('观察已保存，照片上传失败：测试上传失败')
  fireEvent.click(screen.getByRole('button', { name: '保存观察' }))
  await screen.findByText('已上传 2 张照片。')
  expect(fetch.mock.calls.filter(([url, init]) => url === '/api/observations' && init?.method === 'POST'))
    .toHaveLength(route === 'new' ? 1 : 0)
  const updates = fetch.mock.calls.filter(([url, init]) => url === '/api/observations/4' && init?.method === 'PUT')
  expect(updates.map(([, init]) => JSON.parse(init?.body as string).version))
    .toEqual(route === 'new' ? ['saved-version'] : ['initial-version', 'saved-version'])
  const uploadsSent = fetch.mock.calls.filter(([url, init]) => url.endsWith('/photos') && init?.method === 'POST')
  expect(uploadsSent).toHaveLength(2)
  for (const [, init] of uploadsSent) expect((init?.body as FormData).getAll('files')).toEqual(files)
})

test('opens the photo wall from navigation, changes page and follows the observation link', async () => {
  const fetch = vi.fn(async (url: string) => {
    if (url.startsWith('/api/photos?')) {
      const page = url.endsWith('2') ? 2 : 1
      return json({
        items: [{ ...photo, observation: { ...observation, location_name: page === 1 ? '上野公园' : '庭院' } }],
        page, page_size: 1, total: 2,
      })
    }
    if (url.endsWith('/photos')) return json([photo])
    return json(observation)
  })
  vi.stubGlobal('fetch', fetch)
  open('/observations/4')

  fireEvent.click(screen.getByRole('link', { name: '照片' }))
  await screen.findByText('第 1 页，共 2 页')
  fireEvent.click(screen.getByRole('link', { name: '下一页' }))
  const card = await screen.findByRole('link', { name: /麻雀.*庭院/ })
  expect(card.querySelector('time')?.dateTime).toBe(observation.observed_at)
  expect(card.querySelector('img')?.getAttribute('src')).toBe(photo.thumb_url)
  fireEvent.click(card)
  await waitFor(() => expect(screen.getByRole('heading', { name: '观察详情' })).toBeTruthy())
})
