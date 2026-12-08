import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { latLng, Marker } from 'leaflet'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'
import type { Observation } from './api'
import CoordinatePicker from './CoordinatePicker'
import * as leafletMap from './leafletMap'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const observation: Observation = {
  version: 'initial-version',
  id: 1, species_id: 1, observed_at: '2026-12-03T00:00:00Z', location_name: '上野公园',
  count: 3, latitude: 0, longitude: 0, notes: null, trip_id: null,
  species: { id: 1, name_zh: '麻雀', name_en: 'Eurasian Tree Sparrow', scientific_name: 'Passer montanus', group: 'bird' },
}

const json = (data: unknown) => ({ ok: true, json: async () => data })

test('reads every map page, skips incomplete coordinates and opens observation details', async () => {
  const second = { ...observation, id: 3, latitude: 35, longitude: 139,
    species: { ...observation.species, group: 'insect' } }
  const fetch = vi.fn()
    .mockResolvedValueOnce(json({ items: [observation, { ...observation, id: 2, latitude: null }], total: 101, page_size: 100 }))
    .mockResolvedValueOnce(json({ items: [second], total: 101, page_size: 100 }))
    .mockResolvedValueOnce(json(observation))
    .mockResolvedValueOnce(json([]))
  vi.stubGlobal('fetch', fetch)
  render(<MemoryRouter initialEntries={['/map']}><App /></MemoryRouter>)

  const map = await screen.findByRole('region', { name: '观察地图' })
  expect(fetch.mock.calls.slice(0, 2).map(([url]) => url)).toEqual([
    '/api/observations?page=1&page_size=100', '/api/observations?page=2&page_size=100',
  ])
  await waitFor(() => expect(map.querySelectorAll('.leaflet-marker-icon')).toHaveLength(2))
  expect(map.querySelector('.map-point--insect')).toBeTruthy()
  expect(screen.getByRole('list', { name: '类群图例' }).children).toHaveLength(6)

  fireEvent.click(map.querySelector('.map-point--bird')!)
  expect(screen.getByText('Passer montanus')).toBeTruthy()
  expect(screen.getByText(/上野公园 · 3 个/)).toBeTruthy()
  fireEvent.click(screen.getByRole('link', { name: '查看观察详情' }))
  expect(await screen.findByRole('heading', { name: '观察详情' })).toBeTruthy()
})

test('shows an empty map state when no record has complete coordinates', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({
    items: [{ ...observation, longitude: null }], total: 1, page_size: 100,
  })))
  render(<MemoryRouter initialEntries={['/map']}><App /></MemoryRouter>)
  expect(await screen.findByText('还没有带经纬度的观察记录。')).toBeTruthy()
  expect(screen.queryByRole('region', { name: '观察地图' })).toBeNull()
})

test('synchronizes initial coordinates, map clicks, marker drags and typed edits', () => {
  const createMap = vi.spyOn(leafletMap, 'createMap')
  render(<CoordinatePicker latitude={35} longitude={139} />)
  const map = createMap.mock.results[0].value as ReturnType<typeof leafletMap.createMap>
  const latitude = screen.getByLabelText<HTMLInputElement>('纬度')
  const longitude = screen.getByLabelText<HTMLInputElement>('经度')
  let pin: Marker | undefined
  map.eachLayer((layer) => { if (layer instanceof Marker) pin = layer })
  expect(pin?.getLatLng()).toEqual(latLng(35, 139))
  expect(pin?.dragging?.enabled()).toBe(true)

  act(() => { map.fire('click', { latlng: latLng(36.1234567, 140) }) })
  expect([latitude.value, longitude.value]).toEqual(['36.123457', '140.000000'])
  expect(pin?.getLatLng()).toEqual(latLng(36.123457, 140))

  act(() => { pin!.setLatLng([37, 181]).fire('dragend') })
  expect([latitude.value, longitude.value]).toEqual(['37.000000', '-179.000000'])
  expect(pin?.getLatLng()).toEqual(latLng(37, -179))

  fireEvent.change(latitude, { target: { value: '0' } })
  expect(pin?.getLatLng()).toEqual(latLng(0, -179))
  fireEvent.change(longitude, { target: { value: '' } })
  expect(map.hasLayer(pin!)).toBe(false)
})
