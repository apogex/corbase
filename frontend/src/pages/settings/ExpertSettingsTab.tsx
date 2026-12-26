import type { Dispatch, SetStateAction } from 'react'
import { Info } from 'lucide-react'
import { useI18n } from '../../i18n/context'
import {
  resetExpertSection,
  type ExpertSectionKey,
} from '../../utils/athleteSettingsHelpers'
import type { AthleteFormDraft } from '../../utils/athleteValidation'
import { ExpertBaselinesSection } from './ExpertBaselinesSection'
import { ExpertIntensitySection } from './ExpertIntensitySection'
import { ExpertLoadSection } from './ExpertLoadSection'
import { ExpertRecoverySection } from './ExpertRecoverySection'
import { ExpertRunningSection } from './ExpertRunningSection'

interface ExpertSettingsTabProps {
  original: AthleteFormDraft | null
  draft: AthleteFormDraft
  errors: Record<string, string>
  openSections: Record<ExpertSectionKey, boolean>
  onToggleSection: (key: ExpertSectionKey) => void
  setDraft: Dispatch<SetStateAction<AthleteFormDraft | null>>
  updatePersonal: <K extends keyof AthleteFormDraft['personal']>(
    key: K,
    val: AthleteFormDraft['personal'][K],
  ) => void
  updateRace: <K extends keyof AthleteFormDraft['reference_race']>(
    key: K,
    val: AthleteFormDraft['reference_race'][K],
  ) => void
  updateWeights: <K extends keyof AthleteFormDraft['recovery_weights']>(key: K, val: string) => void
  updateAcwr: <K extends keyof AthleteFormDraft['acwr']>(key: K, val: string) => void
  updateGate: <K extends keyof AthleteFormDraft['readiness_gate']>(key: K, val: string) => void
  updateVdot: <K extends keyof AthleteFormDraft['run_vdot']>(key: K, val: string) => void
}

export function ExpertSettingsTab({
  original,
  draft,
  errors,
  openSections,
  onToggleSection,
  setDraft,
  updatePersonal,
  updateRace,
  updateWeights,
  updateAcwr,
  updateGate,
  updateVdot,
}: ExpertSettingsTabProps) {
  const { t } = useI18n()

  const handleResetSection = (section: ExpertSectionKey) => {
    setDraft((prev) => (prev ? resetExpertSection(prev, section) : prev))
  }

  return (
    <div className="space-y-4">
      {/* Accent teal callout matching OnboardingWizardModal */}
      <div className="flex items-start gap-2.5 rounded-panel border border-teal-500/45 bg-teal-500/10 p-3.5 text-xs">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
        <div className="min-w-0">
          <div className="font-semibold text-teal-400">{t('settingsV2ExpertCalloutTitle')}</div>
          <p className="mt-0.5 text-xs leading-relaxed text-zinc-200">
            {t('settingsV2ExpertCalloutBody')}
          </p>
        </div>
      </div>

      <ExpertRecoverySection
        original={original}
        draft={draft}
        errors={errors}
        open={openSections.recovery}
        onToggle={() => onToggleSection('recovery')}
        onReset={() => handleResetSection('recovery')}
        updateWeights={updateWeights}
        updateGate={updateGate}
      />

      <ExpertLoadSection
        original={original}
        draft={draft}
        errors={errors}
        open={openSections.load}
        onToggle={() => onToggleSection('load')}
        onReset={() => handleResetSection('load')}
        updateAcwr={updateAcwr}
      />

      <ExpertBaselinesSection
        original={original}
        draft={draft}
        errors={errors}
        open={openSections.baselines}
        onToggle={() => onToggleSection('baselines')}
        onReset={() => handleResetSection('baselines')}
        setDraft={setDraft}
        updatePersonal={updatePersonal}
      />

      <ExpertRunningSection
        original={original}
        draft={draft}
        errors={errors}
        open={openSections.running}
        onToggle={() => onToggleSection('running')}
        onReset={() => handleResetSection('running')}
        setDraft={setDraft}
        updatePersonal={updatePersonal}
        updateRace={updateRace}
        updateVdot={updateVdot}
      />

      <ExpertIntensitySection
        original={original}
        draft={draft}
        errors={errors}
        open={openSections.intensity}
        onToggle={() => onToggleSection('intensity')}
        onReset={() => handleResetSection('intensity')}
        setDraft={setDraft}
      />
    </div>
  )
}
