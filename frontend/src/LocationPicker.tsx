import { type InputHTMLAttributes, useEffect, useRef, useState } from 'react'
import { api, type LocationSuggestion } from './api'

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: string
  onChange: (value: string) => void
}

export default function LocationPicker({ value, onChange, ...inputProps }: Props) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<{ keyword: string; items?: LocationSuggestion[]; error?: string }>()
  const input = useRef<HTMLInputElement>(null)
  const keyword = value.trim()
  const suggestions = open && result?.keyword === keyword ? result : undefined

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      api.locations(keyword, controller.signal).then(
        (items) => {
          if (!controller.signal.aborted) setResult({ keyword, items })
        },
        (reason) => {
          if (!controller.signal.aborted) setResult({ keyword, error: reason.message })
        },
      )
    }, 200)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [open, keyword])

  function close() {
    setOpen(false)
    setResult(undefined)
  }

  return <div className="location-picker"
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) close()
    }}
    onKeyDown={(event) => {
      if (event.key === 'Escape' && open) {
        event.preventDefault()
        input.current?.focus()
        close()
      }
    }}>
    <label>地点名
      <input {...inputProps} ref={input} autoComplete="off" value={value}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(event) => {
          if (event.target.value.trim() !== keyword) setResult(undefined)
          setOpen(true)
          onChange(event.target.value)
        }} />
    </label>
    {(suggestions?.error || !!suggestions?.items?.length) && <div className="picker-suggestions">
      {suggestions.error ? <p role="alert">{suggestions.error}</p> : <ul aria-label="候选地点">
        {suggestions.items?.map(({ location_name }) => <li key={location_name}>
          <button type="button" onClick={() => {
            input.current?.focus()
            close()
            onChange(location_name)
          }}>{location_name}</button>
        </li>)}
      </ul>}
    </div>}
  </div>
}
