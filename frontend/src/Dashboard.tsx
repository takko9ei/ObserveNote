import { Link } from 'react-router-dom'
import { api } from './api'
import { GroupChart, MonthlyChart, Rankings } from './StatsViews'
import { Names, Status, useRequest } from './recordView'

const tokyoDate = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tokyo',
})

export default function Dashboard() {
  const { data, error, retry } = useRequest(api.stats)
  return <>
    <div className="heading">
      <h1 tabIndex={-1}>统计</h1>
      <Link className="button" to="/observations/new">新建观察</Link>
    </div>
    {!data ? <Status error={error} retry={retry} /> : <div className="dashboard">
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
      <Rankings top_species={data.top_species} top_locations={data.top_locations} />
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
