import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, type NavigateFunction } from 'react-router-dom'
import { latLngBounds, marker } from 'leaflet'
import { api, speciesGroups, type Observation } from './api'
import { coordinates, createMap, pointIcon } from './leafletMap'

const groups = { ...speciesGroups, other: '其他' }
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' })

export function useMapObservations() {
  const [data, setData] = useState<Observation[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    api.mapObservations(controller.signal).then(
      (items) => { if (!controller.signal.aborted) setData(items) },
      (reason) => { if (!controller.signal.aborted) setError(reason.message || '无法连接服务器') },
    )
    return () => controller.abort()
  }, [])
  return { data, error }
}

function popup(observations: Observation[], navigate: NavigateFunction) {
  const content = document.createElement('div')
  content.className = 'map-popup'
  for (const { id, species, observed_at, location_name, count } of observations) {
    const summary = document.createElement('div')
    const name = document.createElement('strong')
    name.textContent = species.name_zh
    const names = document.createElement('span')
    names.className = 'names'
    const scientific = document.createElement('i')
    scientific.textContent = species.scientific_name
    names.append(species.name_en, ' · ', scientific)
    const details = document.createElement('div')
    details.textContent = `${dateFormat.format(new Date(observed_at))} · ${location_name} · ${count} 个`
    const link = document.createElement('a')
    link.href = `/observations/${id}`
    link.textContent = '查看观察详情'
    link.addEventListener('click', (event) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      void navigate(link.pathname)
    })
    summary.append(name, names, details, link)
    content.append(summary)
  }
  return content
}

export function ObservationMap({ observations }: { observations: Observation[] }) {
  const container = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const points = useMemo(() => observations.flatMap((observation) => {
    const position = coordinates(observation.latitude, observation.longitude)
    const group = Object.hasOwn(speciesGroups, observation.species.group) ? observation.species.group : 'other'
    return position ? [{ observation, position, group }] : []
  }), [observations])

  useEffect(() => {
    if (!points.length) return
    const instance = createMap(container.current!)
    const bounds = latLngBounds(points.map(({ position }) => position))
    instance.fitBounds(bounds, { padding: [24, 24], maxZoom: 13 })

    // Every observation has a marker. Coincident markers share a popup so each record stays reachable.
    const byPosition = new Map<string, Observation[]>()
    for (const { position, observation } of points) {
      const key = position.join(',')
      const existing = byPosition.get(key)
      if (existing) existing.push(observation)
      else byPosition.set(key, [observation])
    }
    for (const { observation, position, group } of points) {
      marker(position, { icon: pointIcon(group), title: observation.species.name_zh })
        .bindPopup(() => popup(byPosition.get(position.join(','))!, navigate), { maxHeight: 160 })
        .addTo(instance)
    }
    return () => { instance.remove() }
  }, [points, navigate])

  if (!points.length) return <p>还没有带经纬度的观察记录。</p>
  return <>
    <div ref={container} className="leaflet-map overview-map" role="region" aria-label="观察地图" />
    <ul className="map-legend" aria-label="类群图例">
      {Object.entries(groups).filter(([group]) => group !== 'other' || points.some((point) => point.group === group))
        .map(([group, label]) => <li key={group}>
          <span className={`map-point map-point--${group}`} aria-hidden="true" />{label}
        </li>)}
    </ul>
  </>
}
