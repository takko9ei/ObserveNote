import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'
import { type YearReport } from './api'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const sparrow = {
  id: 1, name_zh: '麻雀', name_en: 'Eurasian Tree Sparrow', scientific_name: 'Passer montanus', group: 'bird',
}

const empty: YearReport = {
  year: 2027, total_observations: 0, species_count: 0, location_count: 0,
  monthly: Array.from({ length: 12 }, (_, index) => ({
    month: `2027-${String(index + 1).padStart(2, '0')}`, observation_count: 0,
  })),
  groups: [], top_species: [], top_locations: [], new_species: [],
  first_observation_date: null, last_observation_date: null,
}

const previous: YearReport = {
  ...empty, year: 2026, total_observations: 2, species_count: 1, location_count: 1,
  monthly: empty.monthly.map(({ month }, index) => ({
    month: month.replace('2027', '2026'), observation_count: index === 1 ? 2 : 0,
  })),
  groups: [{ group: 'bird', observation_count: 2, species_count: 1 }],
  top_species: [{ ...sparrow, observation_count: 2 }],
  top_locations: [{ location_name: '上野公园', observation_count: 2 }],
  new_species: [{ ...sparrow, first_observed_date: '2026-02-01' }],
  first_observation_date: '2026-02-01', last_observation_date: '2026-02-28',
}

function renderReport() {
  vi.setSystemTime(new Date('2026-12-31T23:00:00Z'))
  const fetch = vi.fn(async (url: string) => {
    const payloads: Record<string, unknown> = {
      '/api/reports/years': [2027, 2026],
      '/api/reports/year?year=2027': empty,
      '/api/reports/year?year=2026': previous,
      '/api/species/1': {
        ...sparrow, observations: [], observation_count: 2,
        first_observed_at: '2026-01-31T15:00:00Z', last_observed_at: '2026-02-28T00:00:00Z',
      },
    }
    return { ok: true, json: async () => payloads[url] }
  })
  vi.stubGlobal('fetch', fetch)
  render(<MemoryRouter initialEntries={['/reports/year']}><App /></MemoryRouter>)
  return fetch
}

test('defaults to the Tokyo year and shows zero counts and an empty state', async () => {
  const fetch = renderReport()
  expect(screen.getByRole('link', { name: '年度报告' }).getAttribute('aria-current')).toBe('page')
  await waitFor(() => {
    const selector = screen.getByRole<HTMLSelectElement>('combobox', { name: '年份' })
    expect(selector.value).toBe('2027')
    expect([...selector.options].map((option) => option.value)).toEqual(['2027', '2026'])
    expect(screen.getByText('2027 年没有观察记录。')).toBeTruthy()
    expect([...screen.getByRole('region', { name: '2027 年观察概览' }).querySelectorAll('dd')]
      .map((count) => count.textContent)).toEqual(['0', '0', '0'])
    expect(fetch).toHaveBeenCalledWith('/api/reports/year?year=2027', undefined)
  })
})

test('switches years, shows the report and opens a newly recorded species', async () => {
  const fetch = renderReport()
  await waitFor(() => expect(screen.getByRole('option', { name: '2026 年' })).toBeTruthy())
  fireEvent.change(screen.getByRole('combobox', { name: '年份' }), { target: { value: '2026' } })
  await waitFor(() => {
    const overview = screen.getByRole('region', { name: '2026 年观察概览' })
    expect([...overview.querySelectorAll('dd')].map((count) => count.textContent)).toEqual(['2', '1', '1'])
    expect(within(overview).getByText('2026-02-28')).toBeTruthy()
    const chart = screen.getByRole('list', { name: '2026 年观察次数柱状图' })
    expect(chart.querySelectorAll('rect')).toHaveLength(12)
    expect(within(chart).getByRole('listitem', { name: '2026-02：2 次' })).toBeTruthy()
    expect(within(chart).getByRole('listitem', { name: '2026-03：0 次' })).toBeTruthy()
    expect(within(screen.getByRole('region', { name: '类群分布' })).getByText('2 次观察 · 1 种')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: '物种排行' })).getByRole('link', { name: /麻雀/ })).toBeTruthy()
    const location = screen.getByRole('link', { name: '上野公园' })
    expect(new URLSearchParams(location.getAttribute('href')?.split('?')[1]).get('date_to')).toBe('2026-12-31')
    expect(fetch).toHaveBeenCalledWith('/api/reports/year?year=2026', undefined)
  })
  const species = within(screen.getByRole('region', { name: '今年新记录物种' })).getByRole('link', { name: /麻雀.*2026-02-01/ })
  fireEvent.click(species)
  await waitFor(() => expect(screen.getByRole('heading', { name: '麻雀' })).toBeTruthy())
})
