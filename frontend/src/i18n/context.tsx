import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import { translations, type Lang, type TranslationKey } from './translations'

export const SUPPORTED_LANGUAGES: ReadonlyArray<{ code: Lang; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'ru', label: 'Русский' },
]

interface LanguageContextValue {
  lang: Lang
  setLang: (lang: Lang) => void
  t: (key: TranslationKey) => string
}

export const LANG_STORAGE_KEY = 'hm_lang'

export function readStoredLang(): Lang {
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY)
    return saved === 'ru' ? 'ru' : 'en'
  } catch {
    return 'en'
  }
}

export function writeStoredLang(lang: Lang): void {
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang)
  } catch {
    // ignore storage errors
  }
}

const LanguageContext = createContext<LanguageContextValue | null>(null)

export function LanguageProvider({
  children,
  initialLang,
}: {
  children: ReactNode
  initialLang?: Lang
}) {
  const [lang, setLangState] = useState<Lang>(() => initialLang ?? readStoredLang())

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    writeStoredLang(next)
    void api.updateUiPreferences({ lang: next }).catch(() => {
      // ignore offline preference sync errors; localStorage already updated
    })
  }, [])

  const t = (key: TranslationKey): string => {
    return translations[lang][key] as string
  }

  return (
    <LanguageContext.Provider value={{ lang, setLang, t }}>
      {children}
    </LanguageContext.Provider>
  )
}

export function useI18n(): LanguageContextValue {
  const ctx = useContext(LanguageContext)
  if (!ctx) throw new Error('useI18n must be used inside LanguageProvider')
  return ctx
}
