/// <reference types="vite/client" />
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import html from '../index.html?raw'
import ThemeSelect from './ThemeSelect'

const root = document.documentElement
const storageKey = 'observenote-theme'

function runPageStartup() {
  const page = new DOMParser().parseFromString(html, 'text/html')
  const startup = page.querySelector('head script:not([src])')
  if (!startup?.textContent) throw new Error('Missing theme startup script')
  new Function(startup.textContent)()
}

afterEach(() => {
  cleanup()
  delete root.dataset.theme
  localStorage.clear()
})

test('follows the system by default without setting an explicit theme', () => {
  runPageStartup()
  render(<ThemeSelect />)
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: '主题' }).value).toBe('system')
  expect(root.dataset.theme).toBeUndefined()
  expect(localStorage.getItem(storageKey)).toBeNull()
})

test('applies and persists each theme selection', () => {
  render(<ThemeSelect />)
  const select = screen.getByRole('combobox', { name: '主题' })
  for (const theme of ['dark', 'light', 'system']) {
    fireEvent.change(select, { target: { value: theme } })
    expect(root.dataset.theme).toBe(theme)
    expect(localStorage.getItem(storageKey)).toBe(theme)
  }
})

test('restores the saved theme at page startup after a reload', () => {
  const { unmount } = render(<ThemeSelect />)
  fireEvent.change(screen.getByRole('combobox', { name: '主题' }), { target: { value: 'dark' } })
  unmount()
  delete root.dataset.theme

  runPageStartup()
  expect(root.dataset.theme).toBe('dark')
  render(<ThemeSelect />)
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: '主题' }).value).toBe('dark')
})
