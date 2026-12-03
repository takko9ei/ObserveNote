import { Link } from 'react-router-dom'
import { speciesGroups, type DashboardStats } from './api'
import { Names } from './recordView'

export function MonthlyChart({
  months, label = '近 12 个月观察次数柱状图',
}: { months: DashboardStats['monthly']; label?: string }) {
  const maximum = Math.max(...months.map((entry) => entry.observation_count))
  if (maximum <= 0) return <p>近 12 个月没有观察记录。</p>

  return <ol className="monthly-chart" aria-label={label}>
    {months.map(({ month, observation_count }) => {
      const height = observation_count / maximum * 80
      return <li key={month} aria-label={`${month}：${observation_count} 次`}>
        <span>{observation_count}</span>
        <svg viewBox="0 0 28 80" aria-hidden="true">
          <rect x="3" y={80 - height} width="22" height={height} rx="2" />
        </svg>
        <time dateTime={month}>{Number(month.slice(5))}月</time>
      </li>
    })}
  </ol>
}

export function GroupChart({ groups }: { groups: DashboardStats['groups'] }) {
  if (!groups.length) return <p>暂无类群分布。</p>
  const maximum = Math.max(...groups.map((entry) => entry.observation_count))
  return <ul className="group-chart">
    {groups.map(({ group, observation_count, species_count }) => <li key={group}>
      <div>
        <strong>{speciesGroups[group as keyof typeof speciesGroups] ?? group}</strong>
        <span>{observation_count} 次观察 · {species_count} 种</span>
      </div>
      <svg width="100%" height="10" aria-hidden="true">
        <rect width="100%" height="10" rx="3" className="group-track" />
        <rect width={`${observation_count / maximum * 100}%`} height="10" rx="3" />
      </svg>
    </li>)}
  </ul>
}

export function Rankings({
  top_species, top_locations, dates,
}: Pick<DashboardStats, 'top_species' | 'top_locations'> & {
  dates?: { date_from: string; date_to: string }
}) {
  return <div className="dashboard-rankings">
    <section aria-labelledby="species-ranking-title">
      <h2 id="species-ranking-title">物种排行</h2>
      {top_species.length ? <ol className="ranking">
        {top_species.map((species) => <li key={species.id}>
          <Link to={`/species/${species.id}`}><Names species={species} /></Link>
          <span>{species.observation_count} 次</span>
        </li>)}
      </ol> : <p>暂无物种排行。</p>}
    </section>
    <section aria-labelledby="location-ranking-title">
      <h2 id="location-ranking-title">地点排行</h2>
      {top_locations.length ? <ol className="ranking">
        {top_locations.map(({ location_name, observation_count }) => <li key={location_name}>
          <Link to={'/observations?' + new URLSearchParams({ location: location_name, ...dates })}>{location_name}</Link>
          <span>{observation_count} 次</span>
        </li>)}
      </ol> : <p>暂无地点排行。</p>}
    </section>
  </div>
}
