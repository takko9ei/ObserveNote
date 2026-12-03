export interface SpeciesSummary {
  id: number
  name_zh: string
  name_en: string
  scientific_name: string
}

export interface Species extends SpeciesSummary {
  group: string
  name_ja: string | null
  notes: string | null
  is_custom: boolean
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
  species: SpeciesSummary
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
  observations: (q: string, page: number) =>
    request<ObservationPage>('/observations?' + new URLSearchParams({ q, page: String(page) })),
  observation: (id: string) => request<Observation>('/observations/' + id),
  save: (data: ObservationInput, id?: string) =>
    request<Observation>(id ? '/observations/' + id : '/observations', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  delete: (id: string) => request<void>('/observations/' + id, { method: 'DELETE' }),
  species: () => request<Species[]>('/species'),
}
