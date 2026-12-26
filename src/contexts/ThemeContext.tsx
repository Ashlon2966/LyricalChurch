import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { ThemeMode } from '../types/database'

interface ThemeContextValue {
  theme: ThemeMode
  resolvedTheme: 'dark' | 'light'
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined)

const THEME_STORAGE_KEY = 'lyricalchurch-theme'

function themeKeyForUser(userId?: string | null): string {
  return userId ? `${THEME_STORAGE_KEY}:${userId}` : THEME_STORAGE_KEY
}

function getSystemTheme(): 'dark' | 'light' {
  if (typeof window === 'undefined') return 'dark'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [activeThemeUserId, setActiveThemeUserId] = useState<string | null>(null)
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    if (typeof window === 'undefined') return 'dark'
    try {
      const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
      if (stored === 'dark' || stored === 'light' || stored === 'system') return stored
    } catch {
      // ignore storage restrictions
    }
    return 'dark'
  })

  const [systemTheme, setSystemTheme] = useState<'dark' | 'light'>(getSystemTheme)

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setSystemTheme(mq.matches ? 'dark' : 'light')
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // Synchronize theme preference cleanly per authenticated account (or restore default on sign-out)
  useEffect(() => {
    const onThemeUserSync = (evt: Event) => {
      const detail = (evt as CustomEvent<{ userId?: string | null }>).detail
      const nextUid = detail?.userId ?? null
      setActiveThemeUserId(nextUid)
      try {
        if (nextUid) {
          const userStored = window.localStorage.getItem(themeKeyForUser(nextUid))
          if (userStored === 'dark' || userStored === 'light' || userStored === 'system') {
            setThemeState(userStored)
            return
          }
        }
        const guestStored = window.localStorage.getItem(THEME_STORAGE_KEY)
        setThemeState(
          guestStored === 'dark' || guestStored === 'light' || guestStored === 'system'
            ? guestStored
            : 'dark'
        )
      } catch {
        // ignore storage errors
      }
    }
    window.addEventListener('lc-theme-sync', onThemeUserSync)
    return () => window.removeEventListener('lc-theme-sync', onThemeUserSync)
  }, [])

  const resolvedTheme: 'dark' | 'light' = theme === 'system' ? systemTheme : theme

  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', resolvedTheme === 'dark')
    try {
      window.localStorage.setItem(themeKeyForUser(activeThemeUserId), theme)
      if (!activeThemeUserId) {
        window.localStorage.setItem(THEME_STORAGE_KEY, theme)
      }
    } catch {
      // ignore storage quota/privacy mode errors
    }
  }, [theme, resolvedTheme, activeThemeUserId])

  const setTheme = (next: ThemeMode) => setThemeState(next)
  const toggleTheme = () => setThemeState(resolvedTheme === 'dark' ? 'light' : 'dark')

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider')
  return ctx
}
