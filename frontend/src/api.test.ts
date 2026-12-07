import { afterEach, expect, test, vi } from 'vitest'
import { api } from './api'

afterEach(() => {
  vi.unstubAllGlobals()
})

test('uses the validation message for a 422 response with a detail array', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    detail: [{ loc: ['body', 'date'], msg: 'Invalid date', type: 'date_parsing' }],
  }, { status: 422 })))

  await expect(api.reportYears()).rejects.toThrow(new Error('输入内容有误，请检查日期、必填项或数值范围。'))
})

test('uses the validation message when a 422 response contains invalid JSON', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{', { status: 422 })))

  await expect(api.reportYears()).rejects.toThrow(new Error('输入内容有误，请检查日期、必填项或数值范围。'))
})

test('uses a string detail before the 422 validation message', async () => {
  const detail = '无法生成该年度的报告。'
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ detail }, { status: 422 })))

  await expect(api.reportYears()).rejects.toThrow(new Error(detail))
})

test('uses the status in the fallback message for a 500 response without detail', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({}, { status: 500 })))

  await expect(api.reportYears()).rejects.toThrow(new Error('请求失败（500），请稍后重试。'))
})

test('uses the network message when fetch rejects', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

  await expect(api.reportYears()).rejects.toThrow(new Error('无法连接服务器，请检查网络后重试。'))
})

test('returns parsed JSON for a 200 response', async () => {
  const years = [2026, 2025]
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(years, { status: 200 })))

  await expect(api.reportYears()).resolves.toEqual(years)
})

test('returns undefined for a 204 response', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))

  await expect(api.deleteTrip(7)).resolves.toBeUndefined()
})
