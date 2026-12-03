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
  observations: Pick<Observation, 'id' | 'observed_at' | 'location_name' | 'count'>[]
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
  species: SpeciesSummary & Pick<Species, 'group'>
}

interface ObservationPage {
  items: Observation[]
  total: number
  page: number
  page_size: number
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api' + path, init)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === 'string' ? body.detail : `请求失败（${response.status}）`)
  }
  return response.status === 204 ? undefined as T : response.json()
}

export const api = {
  observations: (q: string, page: number, location = '') => {
    const params = new URLSearchParams({ q, page: String(page) })
    if (location) params.set('location', location)
    return request<ObservationPage>('/observations?' + params)
  },
  async mapObservations(signal: AbortSignal) {
    const items: Observation[] = []
    for (let page = 1; ; page++) {
      const params = new URLSearchParams({ page: String(page), page_size: '100' })
      const result = await request<ObservationPage>('/observations?' + params, { signal })
      items.push(...result.items)
      if (!result.items.length || page * result.page_size >= result.total) return items
    }
  },
  observation: (id: string) => request<Observation>('/observations/' + id),
  save: (data: ObservationInput, id?: string) =>
    request<Observation>(id ? '/observations/' + id : '/observations', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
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
