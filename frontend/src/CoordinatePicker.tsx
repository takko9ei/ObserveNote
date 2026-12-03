import { useEffect, useRef, useState } from 'react'
import { marker, type LatLng, type Map, type Marker } from 'leaflet'
import { coordinates, createMap, defaultCenter, pointIcon } from './leafletMap'

export default function CoordinatePicker({ latitude, longitude }: {
  latitude?: number | null
  longitude?: number | null
}) {
  const [lat, setLat] = useState(latitude?.toString() ?? '')
  const [lng, setLng] = useState(longitude?.toString() ?? '')
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<Map>(null)
  const pin = useRef<Marker>(null)
  const [initialPosition] = useState(() => coordinates(latitude ?? null, longitude ?? null))

  useEffect(() => {
    const instance = createMap(container.current!)
      .setView(initialPosition ?? defaultCenter, initialPosition ? 12 : 5)
    map.current = instance
    instance.on('click', (event) => selectPosition(event.latlng))
    return () => {
      instance.remove()
      pin.current = null
      map.current = null
    }
  }, [initialPosition])

  function selectPosition(point: LatLng) {
    const wrapped = point.wrap()
    setLat(Math.max(-90, Math.min(90, wrapped.lat)).toFixed(6))
    setLng(wrapped.lng.toFixed(6))
  }

  useEffect(() => {
    const instance = map.current!
    const position = coordinates(lat === '' ? null : Number(lat), lng === '' ? null : Number(lng))
    if (!position) {
      pin.current?.remove()
      pin.current = null
      return
    }

    if (pin.current) pin.current.setLatLng(position)
    else {
      const selected = marker(position, {
        draggable: true, icon: pointIcon('selected'), title: '已选位置',
      }).addTo(instance)
      selected.on('dragend', () => selectPosition(selected.getLatLng()))
      pin.current = selected
    }
    if (!instance.getBounds().contains(position)) instance.panTo(position, { animate: false })
  }, [lat, lng])

  return <div className="coordinate-picker">
    <div className="fields">
      <label>纬度<input name="latitude" type="number" step="any" min="-90" max="90"
        value={lat} onChange={(event) => setLat(event.target.value)} /></label>
      <label>经度<input name="longitude" type="number" step="any" min="-180" max="180"
        value={lng} onChange={(event) => setLng(event.target.value)} /></label>
    </div>
    <p className="map-help">点击地图选点，或拖动标记微调。经纬度可留空。</p>
    <div ref={container} className="leaflet-map picker-map" role="region" aria-label="观察位置选点地图" />
  </div>
}
