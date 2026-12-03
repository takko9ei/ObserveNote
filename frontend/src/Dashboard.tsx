import { Link } from 'react-router-dom'
import { api, speciesGroups, type DashboardStats } from './api'
import { Names, Status, useRequest } from './recordView'

const tokyoDate = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo',
})

function MonthlyChart({ months }: { months: DashboardStats['monthly'] }) {
  const maximum = Math.max(...months.map((entry) => entry.observation_count))
  if (maximum <= 0) return <p>近 12 个月没有观察记录。</p>

  return <svg className="monthly-chart" viewBox="0 0 600 180" role="img" aria-label="近 12 个月观察次数柱状图">
    <line x1="0" x2="600" y1="142" y2="142" />
    {months.map(({ month, observation_count }, index) => {
      const x = index * 50 + 25
      const height = observation_count / maximum * 110
      return <g key={month} aria-label={`${month}：${observation_count} 次`}>
        <title>{month}：{observation_count} 次</title>
        <rect x={x - 14} y={142 - height} width="28" height={height} rx="2" />
        <text x={x} y={134 - height}>{observation_count}</text>
        <text x={x} y="164">{month.slice(5)}月</text>
      </g>
    })}
  </svg>
}

function GroupChart({ groups }: { groups: DashboardStats['groups'] }) {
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

export default function Dashboard() {
  const { data, error } = useRequest(api.stats)
  return <>
    <div className="heading">
      <h1>统计</h1>
      <Link className="button" to="/observations/new">新建观察</Link>
    </div>
    {!data ? <Status error={error} /> : <div className="dashboard">
      <section aria-labelledby="overview-title">
        <h2 id="overview-title">观察概览</h2>
        <dl className="stat-counts">
          {[
            ['观察总数', data.total_observations],
            ['本年观察', data.year_observations],
            ['本月观察', data.month_observations],
            ['已观察物种', data.species_count],
            ['地点数', data.location_count],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        {!data.total_observations && <p>还没有观察记录。</p>}
      </section>
      <section aria-labelledby="monthly-title">
        <h2 id="monthly-title">近 12 个月</h2>
        <MonthlyChart months={data.monthly} />
      </section>
      <section aria-labelledby="group-title">
        <h2 id="group-title">类群分布</h2>
        <GroupChart groups={data.groups} />
      </section>
      <div className="dashboard-rankings">
        <section aria-labelledby="species-ranking-title">
          <h2 id="species-ranking-title">物种排行</h2>
          {data.top_species.length ? <ol className="ranking">
            {data.top_species.map((species) => <li key={species.id}>
              <Link to={`/species/${species.id}`}><Names species={species} /></Link>
              <span>{species.observation_count} 次</span>
            </li>)}
          </ol> : <p>暂无物种排行。</p>}
        </section>
        <section aria-labelledby="location-ranking-title">
          <h2 id="location-ranking-title">地点排行</h2>
          {data.top_locations.length ? <ol className="ranking">
            {data.top_locations.map(({ location_name, observation_count }) => <li key={location_name}>
              <Link to={'/observations?' + new URLSearchParams({ location: location_name })}>{location_name}</Link>
              <span>{observation_count} 次</span>
            </li>)}
          </ol> : <p>暂无地点排行。</p>}
        </section>
      </div>
      <section aria-labelledby="recent-title">
        <h2 id="recent-title">最近观察</h2>
        {data.recent.length ? <ul className="records">
          {data.recent.map((item) => <li key={item.id}><Link to={`/observations/${item.id}`}>
            <Names species={item.species} />
            <span className="metadata">
              <time dateTime={item.observed_at}>{tokyoDate.format(new Date(item.observed_at))}</time>
              <span>{item.location_name}</span><span>{item.count} 个</span>
            </span>
          </Link></li>)}
        </ul> : <p>暂无最近观察。</p>}
      </section>
    </div>}
  </>
}
