import { type FormEvent, useEffect, useRef, useState } from 'react'
import { api, speciesGroups, type SpeciesListItem, type SpeciesSummary } from './api'

interface Props {
  selected?: SpeciesSummary
  onSelect: (species: SpeciesSummary | undefined) => void
}

export default function SpeciesPicker({ selected, onSelect }: Props) {
  const [query, setQuery] = useState(selected?.name_zh ?? '')
  const [candidates, setCandidates] = useState<SpeciesListItem[]>()
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const restoringFocusAfterEscape = useRef(false)
  const keyword = query.trim()

  useEffect(() => {
    if (!keyword || selected) return
    let current = true
    const timer = window.setTimeout(() => {
      api.species(keyword, '', 12).then(
        (items) => { if (current) setCandidates(items) },
        (reason: Error) => { if (current) setError(reason.message) },
      )
    }, 200)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [keyword, selected])

  function choose(species: SpeciesSummary) {
    onSelect(species)
    setQuery(species.name_zh)
    setOpen(false)
    setCreating(false)
    input.current?.focus()
  }

  return <section className="species-picker"
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
    }}
    onKeyDown={(event) => {
      if (event.key === 'Escape' && open) {
        setOpen(false)
        restoringFocusAfterEscape.current = true
        input.current?.focus()
        restoringFocusAfterEscape.current = false
      }
    }}>
    <label>搜索物种
      <input ref={input} type="search" autoComplete="off" value={query}
        placeholder="输入中文名、英文名、学名或日文名"
        onFocus={() => { if (!selected && !restoringFocusAfterEscape.current) setOpen(true) }}
        onChange={(event) => {
          const next = event.target.value
          setQuery(next)
          if (next.trim() !== keyword || selected) {
            setCandidates(undefined)
            setError('')
          }
          setCreating(false)
          setOpen(true)
          onSelect(undefined)
        }} />
    </label>
    {selected && <p className="names">{selected.name_en} · <i>{selected.scientific_name}</i></p>}
    {open && keyword && !selected && !creating && <div className="picker-suggestions">
      {error ? <p role="alert">{error}</p> : !candidates ? <p role="status">搜索中…</p>
        : candidates.length ? <ul aria-label="候选物种">
          {candidates.map((species) => <li key={species.id}>
            <button type="button" onClick={() => choose(species)}>
              <strong>{species.name_zh}</strong>
              <span className="names">{species.name_en} · <i>{species.scientific_name}</i>
                {species.name_ja && <> · <span lang="ja">{species.name_ja}</span></>}</span>
            </button>
          </li>)}
        </ul> : <div>
          <p>没有匹配的物种。</p>
          <button type="button" onClick={() => setCreating(true)}>新建自定义物种</button>
        </div>}
    </div>}
    {creating && <CustomSpeciesForm onCreate={choose} onCancel={() => {
      setCreating(false)
      input.current?.focus()
    }} />}
  </section>
}

function CustomSpeciesForm({ onCreate, onCancel }: {
  onCreate: (species: SpeciesSummary) => void
  onCancel: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const value = (field: string) => String(fields.get(field)).trim()
    setBusy(true)
    setError('')
    try {
      onCreate(await api.createSpecies({
        group: value('group'),
        name_zh: value('name_zh'),
        name_en: value('name_en'),
        scientific_name: value('scientific_name'),
        name_ja: value('name_ja') || null,
        notes: value('notes') || null,
      }))
    } catch (reason) {
      setError((reason as Error).message)
      setBusy(false)
    }
  }

  return <form className="custom-species" onSubmit={submit}>
    <h2>新建自定义物种</h2>
    <label>类群<select name="group" required>
      <option value="">请选择类群</option>
      {Object.entries(speciesGroups).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <div className="fields">
      <label>中文名<input name="name_zh" required pattern=".*\S.*" /></label>
      <label>英文名<input name="name_en" required pattern=".*\S.*" /></label>
      <label>学名<input name="scientific_name" required pattern=".*\S.*" /></label>
      <label>日文名（可选）<input name="name_ja" /></label>
    </div>
    <label>物种备注（可选）<textarea name="notes" rows={2} /></label>
    {error && <p role="alert">{error}</p>}
    <div className="actions">
      <button disabled={busy}>创建并选中</button>
      <button type="button" disabled={busy} onClick={onCancel}>取消新建物种</button>
    </div>
  </form>
}
