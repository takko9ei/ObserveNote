import { divIcon, map, tileLayer, type LatLngTuple } from 'leaflet'
import 'leaflet/dist/leaflet.css'

export function createMap(container: HTMLDivElement) {
  const instance = map(container, { scrollWheelZoom: false })
  tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(instance)
  return instance
}

export function pointIcon(group: string) {
  return divIcon({
    className: `map-point map-point--${group}`,
    iconSize: [32, 32],
    popupAnchor: [0, -12],
  })
}

export function coordinates(latitude: number | null, longitude: number | null): LatLngTuple | null {
  if (latitude === null || longitude === null
    || !Number.isFinite(latitude) || Math.abs(latitude) > 90
    || !Number.isFinite(longitude) || Math.abs(longitude) > 180) return null
  return [latitude, longitude]
}

export const defaultCenter: LatLngTuple = [36, 138]
