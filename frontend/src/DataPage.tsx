import { type FormEvent, type ReactNode, useState } from 'react'
import { api, type BackupRestoreReport, type CsvImportReport } from './api'

function CsvReport({ report }: { report: CsvImportReport }) {
  return <>
    <p>成功导入 {report.imported} 行，跳过重复 {report.skipped_duplicates} 行，失败 {report.failures.length} 行。</p>
    {report.created_species > 0 &&
      <p>新建自定义物种 {report.created_species} 种，默认类群为鸟类（{report.default_species_group}）。</p>}
    {report.created_trips > 0 && <p>新建出行 {report.created_trips} 次。</p>}
    {report.failures.length > 0 && <ul>
      {report.failures.map(({ row, reason }) => <li key={row}>第 {row} 行：{reason}</li>)}
    </ul>}
  </>
}

function BackupReport({ report }: { report: BackupRestoreReport }) {
  const labels = { species: '物种', trips: '出行', observations: '观察', photos: '照片' } as const
  return <>
    <ul>
      {(Object.keys(labels) as (keyof typeof labels)[]).map((key) =>
        <li key={key}>{labels[key]}：恢复 {report[key].restored} 条，跳过重复 {report[key].duplicates} 条</li>
      )}
    </ul>
    {report.skipped_photos.length > 0 && <>
      <p>另有 {report.skipped_photos.length} 张照片未恢复。</p>
      <ul>
        {report.skipped_photos.map(({ id, reason }) => <li key={id}>照片 #{id}：{reason}</li>)}
      </ul>
    </>}
  </>
}

function ImportForm<T>({ title, accept, action, submitFile, confirmation, renderReport, children }: {
  title: string
  accept: string
  action: string
  submitFile: (file: File) => Promise<T>
  confirmation?: string
  renderReport: (report: T) => ReactNode
  children?: ReactNode
}) {
  const [file, setFile] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [report, setReport] = useState<T>()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!file || busy || (confirmation && !window.confirm(confirmation))) return
    setBusy(true)
    setError('')
    setReport(undefined)
    try {
      setReport(await submitFile(file))
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <section>
    <h2>{title}</h2>
    <form onSubmit={submit}>
      {children}
      <label>{title}文件<input type="file" accept={accept} required disabled={busy}
        onChange={(event) => setFile(event.target.files?.[0])} /></label>
      <div className="actions"><button disabled={busy || !file}>{action}</button></div>
    </form>
    {error && <p role="alert">{error}</p>}
    <div role="status">
      {busy ? <p>正在处理…</p> : report !== undefined && renderReport(report)}
    </div>
  </section>
}

export default function DataPage() {
  const [skipDuplicates, setSkipDuplicates] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')

  async function download(filename: Parameters<typeof api.exportData>[0]) {
    setExporting(true)
    setExportError('')
    try {
      const blob = await api.exportData(filename)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      try {
        link.click()
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 0)
      }
    } catch (reason) {
      setExportError((reason as Error).message)
    } finally {
      setExporting(false)
    }
  }

  return <>
    <h1 tabIndex={-1}>数据</h1>
    <section>
      <h2>导出</h2>
      <div className="actions">
        <button type="button" disabled={exporting} onClick={() => void download('observations.csv')}>导出 CSV</button>
        <button type="button" disabled={exporting} onClick={() => void download('backup.zip')}>导出 ZIP 备份</button>
      </div>
      {exportError && <p role="alert">{exportError}</p>}
    </section>
    <ImportForm title="CSV 导入" accept=".csv,text/csv" action="导入 CSV"
      submitFile={(file) => api.importCsv(file, skipDuplicates)}
      renderReport={(report) => <CsvReport report={report} />}>
      <label className="checkbox-label"><input type="checkbox" checked={skipDuplicates}
        onChange={(event) => setSkipDuplicates(event.target.checked)} />跳过重复观察</label>
    </ImportForm>
    <ImportForm title="备份恢复" accept=".zip,.json,application/zip,application/json" action="恢复备份" submitFile={api.restoreBackup}
      confirmation="将此备份合并到现有数据并跳过重复记录。确认恢复？"
      renderReport={(report) => <BackupReport report={report} />}>
      <p>支持 ZIP 备份和旧版 JSON。ZIP 包含照片，旧版 JSON 只能关联上传目录中已有的照片文件。</p>
    </ImportForm>
  </>
}
