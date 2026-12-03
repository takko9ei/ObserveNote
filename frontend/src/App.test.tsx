import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

test('renders the observation landing page and navigation', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ items: [], total: 0, page: 1, page_size: 20 }),
  }))

  render(<MemoryRouter><App /></MemoryRouter>)

  expect(screen.getByRole('heading', { name: '观察记录' })).toBeTruthy()
  expect(screen.getByRole('link', { name: '物种' }).getAttribute('href')).toBe('/species')
  expect(screen.getByRole('link', { name: '新建观察' }).getAttribute('href')).toBe('/observations/new')
  expect(await screen.findByText('这里还没有观察记录。')).toBeTruthy()
})
