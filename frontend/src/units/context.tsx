import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import {
  DEFAULT_UNIT_PREFERENCES,
  applyGlobalDimensionChange,
  applyGlobalPresetChange,
  applyMetricOverride,
  resetAllMetricOverrides,
  sanitizeUnitPreferences,
  type DisplayUnitId,
  type UnitDimension,
  type UnitPreferences,
} from '../utils/units'

export const UNITS_STORAGE_KEY = 'corbase_units'

interface UnitsContextValue {
  units: UnitPreferences
  unitsPersisted: boolean
  setPreset: (preset: 'metric' | 'imperial') => void
  setDimension: <K extends UnitDimension>(dimension: K, value: UnitPreferences[K]) => void
  setMetricOverride: (
    shortKey: string,
    canonicalUnit: string | null | undefined,
    unit: DisplayUnitId | null,
  ) => void
  resetAllOverrides: () => void
  replaceUnits: (next: UnitPreferences) => void
}

const UnitsContext = createContext<UnitsContextValue | null>(null)

export function readStoredUnits(): UnitPreferences {
  try {
    const raw = window.localStorage.getItem(UNITS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_UNIT_PREFERENCES, metric_overrides: {} }
    return sanitizeUnitPreferences(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_UNIT_PREFERENCES, metric_overrides: {} }
  }
}

export function writeStoredUnits(units: UnitPreferences): void {
  try {
    window.localStorage.setItem(UNITS_STORAGE_KEY, JSON.stringify(units))
  } catch {
    // ignore storage errors
  }
}

function persistUnits(next: UnitPreferences): void {
  writeStoredUnits(next)
  void api.updateUiPreferences({ units: next }).catch(() => {
    // ignore offline preference sync errors; localStorage already updated
  })
}

export function UnitsProvider({
  children,
  initialUnits,
  initialPersisted = false,
}: {
  children: ReactNode
  initialUnits?: UnitPreferences
  initialPersisted?: boolean
}) {
  const [units, setUnitsState] = useState<UnitPreferences>(() =>
    initialUnits ? sanitizeUnitPreferences(initialUnits) : readStoredUnits(),
  )
  const [unitsPersisted, setUnitsPersisted] = useState<boolean>(initialPersisted)

  const commit = useCallback((next: UnitPreferences) => {
    const clean = sanitizeUnitPreferences(next)
    setUnitsState(clean)
    setUnitsPersisted(true)
    persistUnits(clean)
  }, [])

  const setPreset = useCallback(
    (preset: 'metric' | 'imperial') => {
      commit(applyGlobalPresetChange(preset))
    },
    [commit],
  )

  const setDimension = useCallback(
    <K extends UnitDimension>(dimension: K, value: UnitPreferences[K]) => {
      setUnitsState((prev) => {
        const next = applyGlobalDimensionChange(prev, dimension, value)
        setUnitsPersisted(true)
        persistUnits(next)
        return next
      })
    },
    [],
  )

  const setMetricOverride = useCallback(
    (shortKey: string, canonicalUnit: string | null | undefined, unit: DisplayUnitId | null) => {
      setUnitsState((prev) => {
        const next = applyMetricOverride(prev, shortKey, canonicalUnit, unit)
        setUnitsPersisted(true)
        persistUnits(next)
        return next
      })
    },
    [],
  )

  const resetAllOverrides = useCallback(() => {
    setUnitsState((prev) => {
      const next = resetAllMetricOverrides(prev)
      setUnitsPersisted(true)
      persistUnits(next)
      return next
    })
  }, [])

  const contextValue = useMemo<UnitsContextValue>(
    () => ({
      units,
      unitsPersisted,
      setPreset,
      setDimension,
      setMetricOverride,
      resetAllOverrides,
      replaceUnits: commit,
    }),
    [units, unitsPersisted, setPreset, setDimension, setMetricOverride, resetAllOverrides, commit],
  )

  return (
    <UnitsContext.Provider value={contextValue}>
      {children}
    </UnitsContext.Provider>
  )
}

export function useUnits(): UnitsContextValue {
  const ctx = useContext(UnitsContext)
  if (!ctx) throw new Error('useUnits must be used inside UnitsProvider')
  return ctx
}
