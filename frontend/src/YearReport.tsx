import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from './api'
import { Names, Status, useRequest } from './recordView'
import { GroupChart, MonthlyChart, Rankings } from './StatsViews'

const tokyoYear = new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'Asia/Tokyo' })

function ReportContents({ year }: { year: number }) {
  const load = useCallback(() => api.yearReport(year), [year])
  const { data, error, retry } = useRequest(load)
  if (!data) return <Status error={error} retry={retry} />

  return <div className="dashboard">
    <section aria-labelledby="report-overview">
      <h2 id="report-overview">{year} 年观察概览</h2>
      <dl className="stat-counts">
        {[
          ['观察总数', data.total_observations],
          ['新增物种', data.species_count],
          ['地点数', data.location_count],
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {data.first_observation_date && data.last_observation_date && <p className="metadata">
        <span>最早观察 <time dateTime={data.first_observation_date}>{data.first_observation_date}</time></span>
        <span>最晚观察 <time dateTime={data.last_observation_date}>{data.last_observation_date}</time></span>
      </p>}
      {!data.total_observations && <p>{year} 年没有观察记录。</p>}
    </section>
    {data.total_observations > 0 && <>
      <section aria-labelledby="report-monthly">
        <h2 id="report-monthly">按月观察</h2>
        <MonthlyChart months={data.monthly} label={`${year} 年观察次数柱状图`} />
      </section>
      <section aria-labelledby="report-groups">
        <h2 id="report-groups">类群分布</h2>
        <GroupChart groups={data.groups} />
      </section>
      <Rankings top_species={data.top_species} top_locations={data.top_locations}
        dates={{ date_from: `${year}-01-01`, date_to: `${year}-12-31` }} />
      <section aria-labelledby="report-new-species">
        <h2 id="report-new-species">今年新记录物种</h2>
        {data.new_species.length ? <ul className="records">
          {data.new_species.map((species) => <li key={species.id}><Link to={`/species/${species.id}`}>
            <Names species={species} />
            <span className="metadata">首见 <time dateTime={species.first_observed_date}>{species.first_observed_date}</time></span>
          </Link></li>)}
        </ul> : <p>该年没有首次记录的物种。</p>}
      </section>
    </>}
  </div>
}

export default function YearReport() {
  const [year, setYear] = useState(() => Number(tokyoYear.format(new Date())))
  const { data: years, error, retry } = useRequest(api.reportYears)
  return <>
    <div className="heading">
      <h1 tabIndex={-1}>年度报告</h1>
      <label>年份 <select value={year} disabled={!years} onChange={(event) => setYear(Number(event.target.value))}>
        {(years ?? [year]).map((option) => <option key={option} value={option}>{option} 年</option>)}
      </select></label>
    </div>
    {error && <Status error={`无法加载可选年份。${error}`} retry={retry} />}
    <ReportContents key={year} year={year} />
  </>
}
