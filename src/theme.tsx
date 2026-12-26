import { useEffect, useState, useSyncExternalStore } from 'react'

type Theme = 'light' | 'dark'

// Same key as ocampomico.com, so one choice covers the site and its tools. index.html reads it too.
const THEME_KEY = 'color-mode'

const systemDark = window.matchMedia('(prefers-color-scheme: dark)')

const onSystemChange = (notify: () => void) => {
  systemDark.addEventListener('change', notify)
  return () => systemDark.removeEventListener('change', notify)
}

/** The visitor's own pick, or null to follow the system setting. */
function loadChoice(): Theme | null {
  try {
    const stored = localStorage.getItem(THEME_KEY)
    return stored === 'light' || stored === 'dark' ? stored : null
  } catch {
    return null
  }
}

export function ThemeSwitch() {
  const [choice, setChoice] = useState(loadChoice)
  const system: Theme = useSyncExternalStore(onSystemChange, () => systemDark.matches) ? 'dark' : 'light'
  const theme = choice ?? system

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    // Switching back to what the system uses goes back to following it
    const nextChoice = next === system ? null : next
    setChoice(nextChoice)
    try {
      if (nextChoice) localStorage.setItem(THEME_KEY, nextChoice)
      else localStorage.removeItem(THEME_KEY)
    } catch {
      // Storage unavailable: the choice lasts for this session only.
    }
  }

  const dark = theme === 'dark'
  return (
    <button
      type="button"
      role="switch"
      aria-label="Dark mode"
      aria-checked={dark}
      onClick={toggle}
      className="flex min-h-10 items-center gap-2.5 rounded-lg px-3 text-sm text-muted hover:text-ink"
    >
      <span aria-hidden="true" className={`relative h-5 w-9 rounded-full border transition-colors ${dark ? 'border-ink bg-ink' : 'border-field bg-card'}`}>
        <span className={`absolute top-0.5 size-3.5 rounded-full transition-all ${dark ? 'left-[18px] bg-paper' : 'left-0.5 bg-field'}`} />
      </span>
      <span className="hidden sm:inline">Dark mode</span>
    </button>
  )
}
