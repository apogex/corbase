import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import {
  translateKey,
  type Gender,
  type Lang,
  type TranslationKey,
} from './translations'

export const SUPPORTED_LANGUAGES: ReadonlyArray<{ code: Lang; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'ru', label: 'Русский' },
]

interface LanguageContextValue {
  lang: Lang
  setLang: (lang: Lang) => void
  gender: Gender
  setGender: (gender: Gender) => void
  t: (key: TranslationKey) => string
}

export const LANG_STORAGE_KEY = 'corbase_lang'
export const GENDER_STORAGE_KEY = 'corbase_gender'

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

export function readStoredGender(): Gender {
  try {
    return window.localStorage.getItem(GENDER_STORAGE_KEY) === 'female' ? 'female' : 'male'
  } catch {
    return 'male'
  }
}

export function writeStoredGender(gender: Gender): void {
  try {
    window.localStorage.setItem(GENDER_STORAGE_KEY, gender)
  } catch {
    // ignore storage errors
  }
}

const LanguageContext = createContext<LanguageContextValue | null>(null)

export function LanguageProvider({
  children,
  initialLang,
  initialGender,
}: {
  children: ReactNode
  initialLang?: Lang
  initialGender?: Gender
}) {
  const [lang, setLangState] = useState<Lang>(() => initialLang ?? readStoredLang())
  const [gender, setGenderState] = useState<Gender>(() => initialGender ?? readStoredGender())

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    writeStoredLang(next)
    void api.updateUiPreferences({ lang: next }).catch(() => {
      // ignore offline preference sync errors; localStorage already updated
    })
  }, [])

  const setGender = useCallback((next: Gender) => {
    setGenderState((prev) => (prev === next ? prev : next))
    writeStoredGender(next)
  }, [])

  const t = useCallback(
    (key: TranslationKey): string => translateKey(lang, key, gender),
    [lang, gender],
  )

  const contextValue = useMemo<LanguageContextValue>(
    () => ({ lang, setLang, gender, setGender, t }),
    [lang, setLang, gender, setGender, t],
  )

  return (
    <LanguageContext.Provider value={contextValue}>
      {children}
    </LanguageContext.Provider>
  )
}

export function useI18n(): LanguageContextValue {
  const ctx = useContext(LanguageContext)
  if (!ctx) throw new Error('useI18n must be used inside LanguageProvider')
  return ctx
}
