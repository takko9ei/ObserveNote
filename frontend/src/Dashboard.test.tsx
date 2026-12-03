import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'
import { type DashboardStats } from './api'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const empty: DashboardStats = {
  total_observations: 0, year_observations: 0, month_observations: 0,
  species_count: 0, location_count: 0,
  monthly: Array.from({ length: 12 }, (_, index) => ({
    month: `2026-${String(index + 1).padStart(2, '0')}`, observation_count: 0,
  })),
  groups: [], top_species: [], top_locations: [], recent: [],
}

const sparrow = {
  id: 1, name_zh: '麻雀', name_en: 'Eurasian Tree Sparrow', scientific_name: 'Passer montanus', group: 'bird',
}

function renderDashboard(data: DashboardStats) {
  const fetch = vi.fn().mockImplementation(async (url: string) => ({
    ok: true,
    json: async () => url === '/api/stats' ? data : { items: [], total: 0, page_size: 20 },
  }))
  vi.stubGlobal('fetch', fetch)
  render(<MemoryRouter><App /></MemoryRouter>)
  return fetch
}

test('shows dashboard counts, monthly and group bars, and links to observations', async () => {
  const fetch = renderDashboard({
    ...empty,
    total_observations: 17, year_observations: 12, month_observations: 4,
    species_count: 3, location_count: 2,
    monthly: empty.monthly.map((entry, index) => ({ ...entry, observation_count: index === 10 ? 8 : index === 11 ? 4 : 0 })),
    groups: [
      { group: 'bird', observation_count: 12, species_count: 2 },
      { group: 'insect', observation_count: 5, species_count: 1 },
    ],
    top_species: [{ ...sparrow, observation_count: 8 }],
    top_locations: [{ location_name: '上野 & 池', observation_count: 10 }],
    recent: [{ id: 7, species: sparrow, count: 3, location_name: '上野 & 池', observed_at: '2026-12-03T15:30:00Z' }],
  })

  expect(screen.getByRole('link', { name: '统计' }).getAttribute('aria-current')).toBe('page')
  await waitFor(() => {
    for (const [label, value] of [['观察总数', '17'], ['本年观察', '12'], ['本月观察', '4'], ['已观察物种', '3'], ['地点数', '2']]) {
      expect(screen.getByText(label).nextElementSibling?.textContent).toBe(value)
    }
    const chart = screen.getByRole('list', { name: '近 12 个月观察次数柱状图' })
    const heights = [...chart.querySelectorAll('rect')].map((bar) => bar.getAttribute('height'))
    expect(heights).toEqual([...Array(10).fill('0'), '80', '40'])
    expect(within(chart).getByRole('listitem', { name: '2026-12：4 次' })).toBeTruthy()
    const groups = screen.getByRole('region', { name: '类群分布' })
    expect(within(groups).getByText('12 次观察 · 2 种')).toBeTruthy()
    expect(groups.querySelectorAll('svg')).toHaveLength(2)
    expect(groups.querySelectorAll('svg')[1].lastElementChild?.getAttribute('width')).toBe(`${5 / 12 * 100}%`)
  })

  const species = screen.getByRole('region', { name: '物种排行' })
  expect(within(species).getByRole('link', { name: /麻雀/ }).getAttribute('href')).toBe('/species/1')
  const recent = screen.getByRole('region', { name: '最近观察' })
  expect(within(recent).getByRole('link', { name: /麻雀.*上野.*3 个/ }).getAttribute('href')).toBe('/observations/7')
  fireEvent.click(screen.getByRole('link', { name: '上野 & 池' }))
  await waitFor(() => {
    expect(screen.getByRole<HTMLInputElement>('searchbox', { name: '地点名' }).value).toBe('上野 & 池')
    expect(fetch).toHaveBeenLastCalledWith('/api/observations?' + new URLSearchParams({ q: '', page: '1', location: '上野 & 池' }), undefined)
  })
})

test('shows zero counts and empty states without drawing empty charts', async () => {
  renderDashboard(empty)
  await waitFor(() => {
    const counts = screen.getByRole('region', { name: '观察概览' }).querySelectorAll('dd')
    expect(Array.from(counts, (count) => count.textContent)).toEqual(Array(5).fill('0'))
    for (const message of ['还没有观察记录。', '近 12 个月没有观察记录。', '暂无类群分布。', '暂无物种排行。', '暂无地点排行。', '暂无最近观察。']) {
      expect(screen.getByText(message)).toBeTruthy()
    }
    expect(document.querySelector('svg')).toBeNull()
  })
})
