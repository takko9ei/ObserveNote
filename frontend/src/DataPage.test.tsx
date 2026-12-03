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

test('offers both downloads and displays the CSV import report', async () => {
  const fetch = vi.fn(async () => json({
    imported: 2, failures: [{ row: 4, reason: 'count 必须是正整数' }],
    created_species: 1, default_species_group: 'bird', created_trips: 1,
  }))
  vi.stubGlobal('fetch', fetch)
  open()
  expect(screen.getByRole('link', { name: '数据' }).getAttribute('href')).toBe('/data')
  expect(screen.getByRole('link', { name: '导出 CSV' }).getAttribute('href')).toBe('/api/export/observations.csv')
  expect(screen.getByRole('link', { name: '导出 ZIP 备份' }).getAttribute('href')).toBe('/api/export/backup.zip')
  fireEvent.change(screen.getByLabelText('CSV 导入文件'), {
    target: { files: [new File(['csv'], 'observations.csv')] },
  })
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '导入 CSV' })
  expect(submit.disabled).toBe(false)
  fireEvent.submit(submit.form!)
  await waitFor(() => {
    expect(screen.getByText('成功导入 2 行，失败 1 行。')).toBeTruthy()
    expect(screen.getByText('第 4 行：count 必须是正整数')).toBeTruthy()
    expect(screen.getByText('新建自定义物种 1 种，默认类群为鸟类（bird）。')).toBeTruthy()
    expect(screen.getByText('新建出行 1 次。')).toBeTruthy()
  })
  expect(fetch).toHaveBeenCalledWith('/api/import/observations.csv', {
    method: 'POST', body: expect.any(FormData),
  })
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
