import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'

function open() {
  render(<MemoryRouter initialEntries={['/data']}><App /></MemoryRouter>)
}

const json = (data: unknown) => ({ ok: true, json: async () => data })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test.each([
  ['导出 CSV', 'observations.csv', 'text/csv', '请求失败（404），请稍后重试。'],
  ['导出 ZIP 备份', 'backup.zip', 'application/zip', '无法连接服务器，请检查网络后重试。'],
])('reports a failed %s and downloads the original blob on retry', async (label, filename, type, message) => {
  const blob = new Blob(['exported bytes'], { type })
  const readBlob = vi.fn().mockResolvedValue(blob)
  const fetch = vi.fn()
  if (filename === 'observations.csv') {
    fetch.mockResolvedValueOnce({ ok: false, status: 404, json: async () => { throw new SyntaxError() } })
  } else {
    fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  }
  fetch.mockResolvedValueOnce({ ok: true, blob: readBlob })
  vi.stubGlobal('fetch', fetch)
  const createObjectURL = vi.fn().mockReturnValue('blob:export')
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createObjectURL
    static revokeObjectURL = revokeObjectURL
  })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  open()
  const button = screen.getByRole('button', { name: label })
  fireEvent.click(button)
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe(message)
  expect(alert.closest('section')).toBe(button.closest('section'))
  expect(createObjectURL).not.toHaveBeenCalled()
  expect(click).not.toHaveBeenCalled()

  fireEvent.click(button)
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1))
  expect(createObjectURL).toHaveBeenCalledExactlyOnceWith(blob)
  expect(click.mock.contexts[0]).toMatchObject({ href: 'blob:export', download: filename })
  expect(fetch.mock.calls).toEqual(Array.from({ length: 2 }, () => ['/api/export/' + filename, undefined]))
  expect(screen.queryByRole('alert')).toBeNull()
  await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:export'))
})

test.each([false, true])('displays the CSV import report with skip duplicates set to %s', async (skipDuplicates) => {
  const skipped = skipDuplicates ? 3 : 0
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => json({
    imported: 2, skipped_duplicates: skipped, failures: [{ row: 4, reason: 'count 必须是正整数' }],
    created_species: 1, default_species_group: 'bird', created_trips: 1,
  }))
  vi.stubGlobal('fetch', fetch)
  open()
  expect(screen.getByRole('link', { name: '数据' }).getAttribute('href')).toBe('/data')
  const dedupe = screen.getByRole<HTMLInputElement>('checkbox', { name: '跳过重复观察' })
  expect(dedupe.checked).toBe(false)
  if (skipDuplicates) fireEvent.click(dedupe)
  fireEvent.change(screen.getByLabelText('CSV 导入文件'), {
    target: { files: [new File(['csv'], 'observations.csv')] },
  })
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '导入 CSV' })
  expect(submit.disabled).toBe(false)
  fireEvent.submit(submit.form!)
  await waitFor(() => {
    expect(screen.getByText(`成功导入 2 行，跳过重复 ${skipped} 行，失败 1 行。`)).toBeTruthy()
    expect(screen.getByText('第 4 行：count 必须是正整数')).toBeTruthy()
    expect(screen.getByText('新建自定义物种 1 种，默认类群为鸟类（bird）。')).toBeTruthy()
    expect(screen.getByText('新建出行 1 次。')).toBeTruthy()
  })
  expect(fetch).toHaveBeenCalledWith('/api/import/observations.csv', {
    method: 'POST', body: expect.any(FormData),
  })
  const body = fetch.mock.calls[0][1].body as FormData
  expect(body.get('skip_duplicates')).toBe(skipDuplicates ? 'true' : null)
})

test('requires confirmation before restoring and displays duplicate and missing photo reports', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const fetch = vi.fn(async () => json({
    species: { restored: 1, duplicates: 3 }, trips: { restored: 1, duplicates: 0 },
    observations: { restored: 2, duplicates: 1 }, photos: { restored: 0, duplicates: 0 },
    skipped_photos: [{ id: 9, reason: '原图或缩略图缺失，或路径无效' }],
  }))
  vi.stubGlobal('fetch', fetch)
  open()
  fireEvent.change(screen.getByLabelText('备份恢复文件'), {
    target: { files: [new File(['{}'], 'backup.json')] },
  })
  const restore = screen.getByRole<HTMLButtonElement>('button', { name: '恢复备份' })
  expect(restore.disabled).toBe(false)
  fireEvent.submit(restore.form!)
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.submit(restore.form!)
  await waitFor(() => {
    expect(screen.getByText('观察：恢复 2 条，跳过重复 1 条')).toBeTruthy()
    expect(screen.getByText('照片 #9：原图或缩略图缺失，或路径无效')).toBeTruthy()
  })
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/import/backup.zip', {
    method: 'POST', body: expect.any(FormData),
  })
})

test('selects and uploads a ZIP backup and displays restored photos', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => json({
    species: { restored: 0, duplicates: 1 }, trips: { restored: 0, duplicates: 0 },
    observations: { restored: 1, duplicates: 0 }, photos: { restored: 2, duplicates: 0 },
    skipped_photos: [],
  }))
  vi.stubGlobal('fetch', fetch)
  open()
  const input = screen.getByLabelText<HTMLInputElement>('备份恢复文件')
  expect(input.accept.split(',')).toEqual(expect.arrayContaining(['.zip', '.json']))
  const file = new File(['zip'], 'backup.zip', { type: 'application/zip' })
  fireEvent.change(input, { target: { files: [file] } })
  fireEvent.submit(screen.getByRole<HTMLButtonElement>('button', { name: '恢复备份' }).form!)
  expect(await screen.findByText('照片：恢复 2 条，跳过重复 0 条')).toBeTruthy()
  const [[url, options]] = fetch.mock.calls
  expect(url).toBe('/api/import/backup.zip')
  expect((options.body as FormData).get('file')).toBe(file)
})
