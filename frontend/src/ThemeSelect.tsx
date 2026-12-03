import { useState } from 'react'

const storageKey = 'observenote-theme'
type Theme = 'system' | 'light' | 'dark'

function readTheme(): Theme {
  const theme = document.documentElement.dataset.theme
  return theme === 'light' || theme === 'dark' ? theme : 'system'
}

export default function ThemeSelect() {
  const [theme, setTheme] = useState(readTheme)

  function changeTheme(value: Theme) {
    setTheme(value)
    document.documentElement.dataset.theme = value
    try {
      localStorage.setItem(storageKey, value)
    } catch {
      // The current page still uses the selection when storage is unavailable.
    }
  }

  return <select className="theme-select" aria-label="主题" value={theme}
    onChange={(event) => changeTheme(event.target.value as Theme)}>
    <option value="system">跟随系统</option>
    <option value="light">浅色</option>
    <option value="dark">深色</option>
  </select>
}
