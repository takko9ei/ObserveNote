export interface SpeciesSummary {
  id: number
  name_zh: string
  name_en: string
  scientific_name: string
}

export interface SpeciesInput {
  name_zh: string
  name_en: string
  scientific_name: string
  group: string
  name_ja: string | null
  notes: string | null
}

export interface Species extends SpeciesSummary, SpeciesInput {
  is_custom: boolean
}

export interface SpeciesListItem extends Species {
  observation_count: number
}

export interface SpeciesDetail extends Species {
  observations: ObservationSummary[]
  first_observed_at: string | null
  last_observed_at: string | null
}

export const speciesGroups = {
  bird: '鸟类',
  insect: '昆虫',
  mammal: '哺乳动物',
  herptile: '两栖及爬行动物',
  plant: '植物',
  fungus: '菌类',
}

export interface ObservationInput {
  species_id: number
  observed_at: string
  location_name: string
  latitude: number | null
  longitude: number | null
  count: number
  notes: string | null
  trip_id: number | null
}

export interface Observation extends ObservationInput {
  id: number
  version: string
  species: SpeciesSummary & Pick<Species, 'group'>
}

export type LocationSuggestion = { location_name: string; observation_count: number }

export type ObservationSummary = Pick<Observation, 'id' | 'observed_at' | 'location_name' | 'count'>

export interface TripInput {
  title: string
  date: string
  location_name: string
  notes: string | null
}

export interface Trip extends TripInput {
  id: number
}

export interface TripListItem extends Trip {
  observation_count: number
}

export interface TripDetail extends Trip {
  observations: Pick<Observation, 'id' | 'observed_at' | 'location_name' | 'count' | 'species'>[]
}

export interface LifeListItem extends SpeciesSummary {
  observation_count: number
  first_observed_at: string
  last_observed_at: string
}

export interface DashboardStats {
  total_observations: number
  year_observations: number
  month_observations: number
  species_count: number
  location_count: number
  monthly: { month: string; observation_count: number }[]
  groups: { group: string; observation_count: number; species_count: number }[]
  top_species: (Observation['species'] & { observation_count: number })[]
  top_locations: LocationSuggestion[]
  recent: TripDetail['observations']
}

export interface YearReport extends Pick<DashboardStats,
  'total_observations' | 'species_count' | 'location_count' | 'monthly' | 'groups' | 'top_species' | 'top_locations'
> {
  year: number
  new_species: (SpeciesSummary & { first_observed_date: string })[]
  first_observation_date: string | null
  last_observation_date: string | null
}

export interface Photo {
  id: number
  observation_id: number
  caption: string | null
  file_url: string
  thumb_url: string
}

export interface PhotoWallItem extends Photo {
  observation: TripDetail['observations'][number]
}

interface Page<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

async function requestResponse(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch('/api' + path, init).catch((reason) => {
    if (init?.signal?.aborted) throw reason
    throw new Error('无法连接服务器，请检查网络后重试。')
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    if (typeof body?.detail === 'string') throw new Error(body.detail)
    if (response.status === 422) throw new Error('输入内容有误，请检查日期、必填项或数值范围。')
    throw new Error(`请求失败（${response.status}），请稍后重试。`)
  }
  return response
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await requestResponse(path, init)
  return response.status === 204 ? undefined as T : response.json()
}

function listTrips(page: number, pageSize = 20) {
  const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
  return request<Page<TripListItem>>('/trips?' + params)
}

export const api = {
  exportData: async (filename: 'observations.csv' | 'backup.zip') =>
    (await requestResponse('/export/' + filename)).blob(),
  importCsv: (file: File, skipDuplicates = false) =>
    importFile<CsvImportReport>('/import/observations.csv', file,
      skipDuplicates ? { skip_duplicates: 'true' } : {}),
  restoreBackup: (file: File) => importFile<BackupRestoreReport>('/import/backup.zip', file),
  observationPhotos: (id: string) => request<Photo[]>(`/observations/${id}/photos`),
  photoWall: (page: number) => request<Page<PhotoWallItem>>(`/photos?page=${page}`),
  uploadPhotos: (id: string, files: File[]) => {
    const body = new FormData()
    for (const file of files) body.append('files', file)
    return request<Photo[]>(`/observations/${id}/photos`, { method: 'POST', body })
  },
  saveCaption: (id: number, caption: string) => request<Photo>(`/photos/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ caption }),
  }),
  deletePhoto: (id: number) => request<void>(`/photos/${id}`, { method: 'DELETE' }),
  locations: (q: string, signal?: AbortSignal) =>
    request<LocationSuggestion[]>('/locations?' + new URLSearchParams({ q }), { signal }),
  stats: () => request<DashboardStats>('/stats'),
  reportYears: () => request<number[]>('/reports/years'),
  yearReport: (year: number) => request<YearReport>(`/reports/year?year=${year}`),
  trips: listTrips,
  async allTrips() {
    const items: TripListItem[] = []
    for (let page = 1; ; page++) {
      const result = await listTrips(page, 100)
      items.push(...result.items)
      if (!result.items.length || page * result.page_size >= result.total) return items
    }
  },
  trip: (id: string) => request<TripDetail>('/trips/' + id),
  saveTrip: (data: TripInput, id?: number) =>
    request<Trip>(id === undefined ? '/trips' : '/trips/' + id, {
      method: id === undefined ? 'POST' : 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  deleteTrip: (id: number) => request<void>('/trips/' + id, { method: 'DELETE' }),
  lifeList: () => request<LifeListItem[]>('/lifelist'),
  observations: (filters: URLSearchParams, page: number) => {
    const params = new URLSearchParams({ q: filters.get('q') ?? '', page: String(page) })
    for (const key of ['location', 'group', 'date_from', 'date_to']) {
      const value = filters.get(key)
      if (value) params.set(key, value)
    }
    return request<Page<Observation>>('/observations?' + params)
  },
  async mapObservations(signal: AbortSignal) {
    const items: Observation[] = []
    for (let page = 1; ; page++) {
      const params = new URLSearchParams({ page: String(page), page_size: '100' })
      const result = await request<Page<Observation>>('/observations?' + params, { signal })
      items.push(...result.items)
      if (!result.items.length || page * result.page_size >= result.total) return items
    }
  },
  duplicates: (query: string, signal: AbortSignal) =>
    request<ObservationSummary[]>('/observations/duplicates?' + query, { signal }),
  observation: (id: string) => request<Observation>('/observations/' + id),
  save: (data: ObservationInput, record?: Pick<Observation, 'id' | 'version'>) =>
    request<Observation>(record ? '/observations/' + record.id : '/observations', {
      method: record ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record ? { ...data, version: record.version } : data),
    }),
  delete: (id: string) => request<void>('/observations/' + id, { method: 'DELETE' }),
  species: (q = '', group = '', limit?: number) => {
    const params = new URLSearchParams({ q, group })
    if (limit !== undefined) params.set('limit', String(limit))
    return request<SpeciesListItem[]>('/species?' + params)
  },
  speciesDetail: (id: string) => request<SpeciesDetail>('/species/' + id),
  createSpecies: (data: SpeciesInput) => request<Species>('/species', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  }),
}

export interface CsvImportReport {
  imported: number
  skipped_duplicates: number
  failures: { row: number; reason: string }[]
  created_species: number
  default_species_group: string
  created_trips: number
}

export interface BackupRestoreReport {
  species: RestoreCount
  trips: RestoreCount
  observations: RestoreCount
  photos: RestoreCount
  skipped_photos: { id: number; reason: string }[]
}

interface RestoreCount {
  restored: number
  duplicates: number
}

function importFile<T>(path: string, file: File, fields: Record<string, string> = {}) {
  const body = new FormData()
  body.append('file', file)
  for (const [name, value] of Object.entries(fields)) body.append(name, value)
  return request<T>(path, { method: 'POST', body })
}
