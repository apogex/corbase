import { invoke } from '@tauri-apps/api/core'
import type { Lang } from '../i18n/translations'
import { isTauri } from '../utils/platform'
import type {
  EventReadinessSummary,
  RaceGoalConfig,
  ResolvedRaceGoal,
} from '../utils/raceGoal'
import type {
  DashboardTabConfig,
  ProfilePresetId,
  SummaryLayoutConfig,
} from '../utils/summaryLayout'

export type TimeRange = '1D' | '1W' | '1M' | '3M' | '6M' | '1Y' | 'ALL'

export interface MetricItem {
  code: string
  short_key: string
  display_name: string
  unit: string
  chart_type: string
  is_derived: boolean
  has_data: boolean
  sample_count: number
  latest_value: number | null
  latest_display?: string | null
  latest_at: string | null
}

export interface CategoryGroup {
  key?: string
  name: string
  available_count: number
  total_count: number
  has_data: boolean
  metrics: MetricItem[]
}

export type ReadinessSignalId =
  | 'recovery'
  | 'hrv'
  | 'acwr'
  | 'gait'
  | 'rhr'
  | 'temp'
  | 'rr'
  | 'cycle'

export type ReadinessSignalSeverity = 'danger' | 'caution' | 'positive' | 'info' | 'neutral'

export type ReadinessSignalUnitKind = 'pct' | 'z' | 'ratio' | 'delta_bpm' | 'delta_c' | 'br_min'

export interface ReadinessSignalGauge {
  value: number
  min: number
  max: number
  ok_min: number
  ok_max: number
  unit_kind: ReadinessSignalUnitKind
}

export interface ReadinessSignal {
  id: ReadinessSignalId
  severity: ReadinessSignalSeverity
  value: number | null
  delta?: number | null
  state_key: string
  detail: string
  target_metric?: string | null
  widget_id?: string | null
  thresholds?: {
    ok_min?: number | null
    ok_max?: number | null
    low_days?: number | null
    window_days?: number | null
    cycle_phase?: string | null
  }
  gauge?: ReadinessSignalGauge | null
}

export interface SummaryResponse {
  has_data: boolean
  gender?: 'male' | 'female'
  as_of?: string
  readiness?: {
    status: 'GO' | 'CAUTION' | 'NO-GO' | string
    reasons: string[]
    signals?: ReadinessSignal[]
    recovery_score: number | null
    recovery_inputs: number | null
    components: {
      hrv_comp?: number | null
      rhr_comp?: number | null
      sleep_comp?: number | null
      tsb_comp?: number | null
    }
    weights?: {
      hrv?: number
      sleep?: number
      rhr?: number
      stress?: number
    }
    thresholds?: {
      caution_recovery_min: number
      go_recovery_min: number
      rhr_caution_delta?: number
      hrv_z_caution?: number
      temp_caution?: number
      temp_spike?: number
      asymmetry_caution?: number
      asymmetry_nogo?: number
    }
    cycle_baseline?: {
      phase?: string | null
      cycle_day?: number | null
      cycle_length_est?: number | null
      is_irregular?: boolean
      temp_baseline_mode?: string | null
    }
  }
  kpis?: {
    hrv: { value: number | null; baseline: number | null; baseline_days?: number; z_score: number | null; cv_7d: number | null; sparkline: { day: string; value: number }[] }
    rhr: { value: number | null; baseline: number | null; baseline_days?: number; caution_delta?: number; sparkline: { day: string; value: number }[] }
    sleep: { total_min: number | null; nap_min?: number | null; deep_min: number | null; rem_min: number | null; core_min: number | null; awake_min: number | null; score: number | null; efficiency: number | null; regularity_min: number | null; goal_min?: number; sparkline: { day: string; value: number }[] }
    load: { ctl: number | null; atl: number | null; tsb: number | null; acwr: number | null; acwr_risk: string | null; monotony: number | null; strain: number | null; sparkline: { day: string; value: number }[] }
    vitals: { wrist_temp_c: number | null; wrist_temp_delta: number | null; temp_spike: boolean; temp_caution?: number; rr_avg: number | null; rr_baseline_30d?: number | null; rr_baseline_days?: number; rr_spike: boolean; asymmetry_7d: number | null; asymmetry_caution?: number; asymmetry_nogo?: number }
    activity: { steps: number | null; steps_yesterday?: number | null; steps_7d_avg?: number | null; steps_goal?: number; active_energy: number | null; sparkline: { day: string; value: number }[] }
  }
  forecast?: {
    week_start?: string
    week_end?: string
    completed_trimp?: number
    remaining_recommended?: number
    remaining_min?: number
    remaining_max?: number
    days_remaining?: number
    safe_budget_min?: number
    safe_budget_max?: number
    recommended_budget?: number
    scenario_repeat_acwr?: number
    scenario_optimal_tsb?: number
    ramp_capped?: boolean
    trimp_summary?: {
      week_total?: number
      prev_week_total?: number
      wow_pct?: number
      daily_avg?: number
      sessions?: number
      active_days?: number
    }
    trimp_7d?: { day: string; weekday?: number; trimp: number; is_future?: boolean; is_today?: boolean }[]
  }
  marathon?: {
    goal: string | null
    race_goal?: ResolvedRaceGoal | null
    event_readiness?: EventReadinessSummary | null
    vo2max: number | null
    vo2max_day: string | null
    vo2max_pred_min: number | null
    vo2max_pred_str: string | null
    run_vdot: number | null
    run_vdot_pred_min: number | null
    run_vdot_pred_str: string | null
    run_vdot_runs: number | null
    run_vdot_calibrated: boolean | null
    reference_race?: {
      date: string
      time: string
      distance_km: number
    } | null
  }
  recent_workouts?: WorkoutRow[]
  ingest?: {
    filename: string
    source_kind: string
    ingested_at: string
  } | null
  widgets?: {
    sleep_rhythm?: {
      nights: number
      goal_min: number
      avg_duration_min: number
      debt_min: number
      nap_min_14d?: number
      nap_days_14d?: number
      bedtime_sd_min: number | null
      regularity_min: number | null
      social_jetlag_min?: number | null
      avg_bedtime_min?: number | null
      avg_wake_min?: number | null
    } | null
    vo2max?: {
      value: number
      day: string
      delta_90d: number | null
      sparkline: { day: string; value: number }[]
    } | null
    blood_pressure?: {
      sys: number
      dia: number
      day: string
      avg_sys_30d: number
      avg_dia_30d: number
    } | null
    body_weight?: {
      value: number
      day: string
      delta_30d: number | null
      sparkline: { day: string; value: number }[]
    } | null
    recent_journal?: {
      day: string
      tags: string[]
      note_preview: string
    } | null
    training_plan?: {
      planned_count: number
      upcoming: { day: string; title: string; sport: string; duration_min: number | null; distance_km?: number | null }[]
    } | null
    effort_cost?: {
      recent_avg: number | null
      baseline_60d: number
      delta_pct: number | null
      status: 'normal' | 'elevated' | 'easy' | 'insufficient_baseline' | 'no_recent'
      workouts_14d: number
      workouts_60d: number
      avg_effort_14d: number | null
      sparkline: { day: string; value: number }[]
    } | null
  }
}

export interface DashboardConfigResponse {
  version: number
  profile_preset: ProfilePresetId | null
  active_dashboard_id: string | null
  dashboards: DashboardTabConfig[]
  summary_layout: SummaryLayoutConfig | null
  customized: boolean
  onboarding_completed: boolean
}

export interface WorkoutRow {
  id: number
  activity_type: string
  display_type: string
  start_at: string
  end_at: string | null
  duration_min: number | null
  energy_kcal: number | null
  distance_km: number | null
  hr_avg: number | null
  hr_max: number | null
  power_avg: number | null
  indoor: boolean | null
  source_name: string
  trimp: number | null
  load_method: string | null
  z1_min: number | null
  z2_min: number | null
  z3_min: number | null
  z4_min: number | null
  z5_min: number | null
  ef: number | null
  decoupling_pct: number | null
  hrr1_bpm: number | null
  effort: number | null
  srpe: number | null
  srpe_per_trimp: number | null
}

export interface SleepRhythmSegment {
  start_h: number
  end_h: number
  stage: 'Deep' | 'Core' | 'REM' | 'Awake' | 'Sleep' | string
  duration_min: number
}

export interface SleepRhythmNap {
  start_local: string
  end_local: string
  start_h: number
  end_h: number
  duration_min: number
}

export interface SleepRhythmNight {
  day: string
  weekday: number
  is_weekend: boolean
  has_data: boolean
  bed_h: number | null
  wake_h: number | null
  midpoint_h: number | null
  asleep_min: number | null
  deep_min: number | null
  core_min: number | null
  rem_min: number | null
  awake_min: number | null
  efficiency_pct: number | null
  sleep_score: number | null
  hrv_ms: number | null
  rhr_bpm: number | null
  recovery_score: number | null
  segments: SleepRhythmSegment[]
  nap_min?: number
  naps?: SleepRhythmNap[]
  has_nap?: boolean
}

export interface SleepRhythmBucketAvg {
  count: number
  bed_h: number | null
  wake_h: number | null
  midpoint_h: number | null
  asleep_min: number | null
}

export interface SleepRhythmSummary {
  window_days: number
  recorded_nights: number
  cumulative_debt_min: number
  total_nap_min?: number
  nap_days?: number
  avg_asleep_min: number | null
  avg_efficiency_pct: number | null
  avg_bed_h: number | null
  avg_wake_h: number | null
  avg_midpoint_h: number | null
  bedtime_sd_min: number | null
  wake_sd_min: number | null
  consistency_score: number | null
  social_jetlag_min: number | null
  weekday_avg: SleepRhythmBucketAvg | null
  weekend_avg: SleepRhythmBucketAvg | null
}

export interface SleepRhythmDebtPoint {
  day: string
  asleep_min: number
  nap_min?: number
  total_asleep_min?: number
  delta_min: number
  cumulative_min: number
}

export interface SleepRhythmResponse {
  has_data: boolean
  days: number
  start_date: string | null
  end_date: string | null
  max_end_date: string | null
  config_goal_min: number
  goal_min: number
  nights: SleepRhythmNight[]
  debt_series: SleepRhythmDebtPoint[]
  summary: SleepRhythmSummary
}

export interface MetricDetailResponse {
  metric: MetricItem & {
    category: string
    aggregation: string
    description: string
    methodology: string | null
  }
  default_end_date: string
  latest_day: string | null
}

export interface MetricYScale {
  hard_min: number | null
  hard_max: number | null
  clamp_mode: 'strict' | 'soft_expand'
  min_span: number | null
  soft_min: number | null
  soft_max: number | null
  start_at_zero: boolean
  integer_ticks: boolean
  nice_steps: number[]
  outlier_policy: 'clip_and_badge' | 'expand'
}

export interface MetricSeriesResponse {
  metric: MetricDetailResponse['metric']
  range: TimeRange
  start_date: string
  end_date: string
  max_end_date?: string
  chart_type: string
  series: Record<string, any>[]
  thresholds?: Record<string, number>
  summary?: Record<string, any> | null
  y_scale?: MetricYScale | null
  y_scale_secondary?: MetricYScale | null
  out_of_bounds_count?: number
  stats: {
    avg: number | null
    min: number | null
    max: number | null
    total: number | null
    latest: number | null
    baseline: number | null
    prev_period_avg: number | null
    delta_pct: number | null
    count: number
  }
}

export interface IngestStatusResponse {
  watcher_last_scan_at: string | null
  watcher_ingesting?: boolean
  icloud_stubs: string[]
  ignored_files?: { source: string; filename: string }[]
  icloud_subfolder?: string
  sync_root_label?: string
  inbox_mounted?: boolean
  inbox_display_path?: string
  available_folders?: string[]
  watch_icloud?: boolean
  icloud_available?: boolean
  corbase_icloud_mounted?: boolean
  watch_custom_folder?: boolean
  custom_sync_path?: string
  custom_sync_mounted?: boolean
  watch_downloads?: boolean
  downloads_prefix?: string
  downloads_mounted?: boolean
  corbase_ios_last_sync_at?: string | null
  has_corbase_sync_import?: boolean
  legacy_healthsave_active?: boolean
  has_any_import?: boolean
  xml_replace_window?: boolean
  xml_replace_window_days?: number
  xml_file_mounted?: boolean
  xml_file_path?: string
  xml_reimport?: {
    running: boolean
    started_at: string | null
    finished_at: string | null
    replace_window_days: number | null
    filename?: string | null
    last_result: Record<string, unknown> | null
    last_error: string | null
  }
  analytics_recompute?: {
    running: boolean
    pending: boolean
    last_started_at: string | null
    last_finished_at: string | null
    last_error: string | null
  }
  latest_sample_day: string | null
  latest_analytics_day: string | null
  recent_logs: {
    id: number
    filename: string
    source_kind: string
    rows_read: number
    rows_inserted: number
    workouts_upserted: number
    status: string
    duration_ms: number | null
    ingested_at: string
  }[]
}

export interface ChatSession {
  id: string
  title: string
  created_at: string
  updated_at: string
}

export interface ChatMessage {
  id?: number
  role: 'user' | 'assistant'
  content: string
  tool_calls?: { name: string; args?: Record<string, unknown> }[]
  usage?: {
    api_calls: number
    input_tokens: number
    output_tokens: number
    thoughts_tokens?: number
  }
}

export type AiProviderId = 'gemini' | 'ollama' | 'openai' | 'anthropic' | 'openrouter' | 'custom'
export type AiPrivacyMode = 'local' | 'loopback_unverified' | 'cloud'

export interface AiModelOption {
  id: string
  label: string
  tier: string
  size_mb?: number | null
  is_cloud?: boolean
}

export interface AiOllamaDeleteResponse {
  deleted: string[]
  failed: Array<{ model: string; error: string }>
  remaining_models: AiModelOption[]
  settings: AiSettingsResponse
}

export interface AiProviderPublicState {
  id: AiProviderId
  configured: boolean
  privacy_mode: AiPrivacyMode
  key_source: 'ui' | 'env' | 'none'
  key_storage?: 'keychain' | 'file' | 'env' | 'none'
  key_masked: string | null
  has_ui_key: boolean
  has_env_key: boolean
  base_url: string
  num_ctx: number | null
  allow_lan: boolean
  model: string
  enabled_models: string[]
  available_models: AiModelOption[]
}

export type AiQuickPromptBasePack = 'wellness' | 'fitness' | 'endurance'
export type AiQuickPromptOrderScope =
  | 'default'
  | 'metric'
  | 'sleep'
  | 'journal'
  | 'plan'
  | 'settings'
export type AiQuickPromptScope = 'all' | AiQuickPromptOrderScope

export interface AiQuickPromptOverride {
  title: string
  prompt: string
}

export interface AiCustomQuickPrompt {
  id: string
  title: string
  prompt: string
  scope: AiQuickPromptScope
}

export interface AiQuickPromptsPrefs {
  version: number
  base_pack?: AiQuickPromptBasePack | null
  hidden_builtin_ids: string[]
  builtin_overrides: Record<string, AiQuickPromptOverride>
  custom: AiCustomQuickPrompt[]
  order_by_scope: Partial<Record<AiQuickPromptOrderScope, string[]>>
}

export interface AiSettingsResponse {
  active_provider?: AiProviderId
  privacy_mode?: AiPrivacyMode
  local_only_lock?: boolean
  configured: boolean
  key_source: 'ui' | 'env' | 'none'
  key_storage?: 'keychain' | 'file' | 'env' | 'none'
  key_masked: string | null
  has_ui_key: boolean
  has_env_key: boolean
  model: string
  response_style: 'concise' | 'detailed'
  share_journal_with_ai?: boolean
  enabled_models: string[]
  available_models: AiModelOption[]
  providers?: Record<AiProviderId, AiProviderPublicState>
  quick_prompts?: AiQuickPromptsPrefs
}

export interface AiHardwareModelSpec {
  id: string
  label: string
  size_gb: number
  tier: string
  tools: boolean
}

export interface AiHardwareInfo {
  platform: string
  arch: string
  cpu_brand: string
  is_apple_silicon: boolean
  gpu_name?: string | null
  gpu_vram_gb?: number | null
  gpu_backend?: 'metal' | 'cuda' | 'rocm' | 'vulkan' | 'none'
  ram_gb: number
  free_disk_gb: number
  ollama_installed?: boolean
  tier: 'high' | 'recommended' | 'compact' | 'cpu_only'
  gpu_accelerated: boolean
  recommended_model: string
  fast_model: string
  recommended_num_ctx: number
  models_catalog: AiHardwareModelSpec[]
}

export interface AiTestResponse {
  provider?: AiProviderId
  ok: boolean
  reachable?: boolean
  error_kind?: 'unreachable' | 'no_models' | 'model_missing' | null
  models_count?: number
  model: string
  latency_ms?: number
  reply?: string
  error?: string
}

export interface ObservedMaxHrHint {
  bpm: number
  date: string
  workout_type: string
}

export interface AthleteConfig {
  personal: {
    age: number
    gender: 'male' | 'female'
    hrv_baseline_days: number
    hrv_night_hours: [number, number]
    resting_hr_baseline_days: number
    rr_baseline_days: number
    rr_spike_threshold: number
    wrist_temp_baseline_days: number
    wrist_temp_spike_threshold: number
    deep_sleep_goal_min: number
    rem_sleep_goal_min: number
    total_sleep_goal_min: number
    max_safe_asymmetry: number
    max_hard_asymmetry: number
    max_hr: number
    daily_steps_goal?: number
    marathon_goal: string | null
    calibration_factor: number
  }
  race_goal?: RaceGoalConfig | null
  reference_race: {
    date: string | null
    time: string | null
    distance_km: number
  } | null
  recovery_weights: {
    hrv: number
    sleep: number
    rhr: number
    stress: number
  }
  acwr: {
    acute_days: number
    chronic_days: number
    seed_days: number
    sweet_spot_low: number
    sweet_spot_high: number
    danger_threshold: number
    detraining_below: number
    target_acwr: number
    max_weekly_increase: number
    max_gap_fill_days: number
  }
  workout_intensity: Record<string, number>
  readiness_gate: {
    go_recovery_min: number
    caution_recovery_min: number
    low_days_nogo: number
    trend_window_days: number
    hrv_z_caution: number
  }
  run_vdot: {
    window_days: number
    min_runs: number
    min_distance_km: number
    min_duration_min: number
    calibration_factor: number
  }
  gap_lookback_days: number
}

export type JournalSentiment = 'positive' | 'negative' | 'neutral'

export interface JournalCategory {
  id: string
  name_en: string
  name_ru: string
}

export interface JournalTag {
  id: string
  label_en: string
  label_ru: string
  category: string
  sentiment: JournalSentiment
  private: boolean
}

export interface JournalEntry {
  tags: string[]
  note: string
  share_with_ai: boolean
  updated_at?: string
}

export interface JournalStateResponse {
  categories: JournalCategory[]
  tags: JournalTag[]
  entries: Record<string, JournalEntry>
  frequent_tag_ids: string[]
  tags_path: string
  entries_path: string
}

export interface JournalExportResponse {
  encrypted: boolean
  filename: string
  payload: Record<string, unknown>
}

export type PlanSessionStatus = 'completed' | 'partial' | 'missed' | 'planned' | 'unplanned'

export interface PlannedSessionInput {
  day: string
  sport: string
  title: string
  duration_min: number
  trimp: number
  detail?: string
  note?: string
  source?: 'manual' | 'ai'
}

export interface PlanSessionData {
  duration_min: number
  trimp: number
  detail: string
  note: string
  source: 'manual' | 'ai'
  order: number
}

export interface ActualWorkoutMatch {
  workout_id: number
  activity_type: string | null
  display_type: string
  raw_display_type: string
  start_at: string | null
  duration_min: number | null
  distance_km: number | null
  energy_kcal: number | null
  hr_avg: number | null
  hr_max: number | null
  power_avg: number | null
  trimp: number | null
  ef: number | null
  decoupling_pct: number | null
  indoor: boolean | null
  source_name: string | null
}

export interface CalendarSession {
  id: string
  day: string
  sport: string
  raw_sport: string
  title: string
  status: PlanSessionStatus
  plan: PlanSessionData | null
  actual: ActualWorkoutMatch | null
}

export interface CalendarDay {
  day: string
  weekday: number
  is_today: boolean
  sessions: CalendarSession[]
}

export interface CalendarWeek {
  week_start: string
  week_end: string
  is_current: boolean
  planned_trimp: number
  actual_trimp: number
  planned_min: number
  actual_min: number
  days: CalendarDay[]
}

export interface PlanWeekKpis {
  week_start: string
  week_end: string
  done_count: number
  elapsed_planned_count: number
  total_planned_count: number
  compliance_pct: number
  actual_trimp: number
  planned_trimp: number
  actual_min: number
  planned_min: number
  safe_trimp_min: number | null
  safe_trimp_max: number | null
  recommended_trimp: number | null
  acwr: number | null
  sport_mix: { sport: string; raw_sport: string; minutes: number }[]
}

export interface TrainingPlanResponse {
  today: string
  start_date: string
  end_date: string
  plan_path: string
  weeks: CalendarWeek[]
  current_week_kpis: PlanWeekKpis
  known_sports: string[]
}

export interface ApplyPlanRequest {
  sessions: PlannedSessionInput[]
  replace_start?: string
  replace_end?: string
  mode?: 'replace_range' | 'replace_days' | 'append'
}

import type { UnitPreferences } from '../utils/units'
export type { UnitPreferences }

export type ThemeMode = 'dark' | 'light'
export type ThemePreference = 'system' | 'dark' | 'light'

export interface UiPreferencesResponse {
  theme: ThemePreference
  theme_persisted?: boolean
  lang: Lang
  persisted: boolean
  units?: UnitPreferences
  units_persisted?: boolean
}

export interface StorageFileInfo {
  name: string
  exists: boolean
  size_bytes: number | null
  modified_at: string | null
}

export interface StorageStatusResponse {
  mode: 'local' | 'sync_root' | 'custom_root'
  configs_subfolder: string
  custom_path?: string | null
  default_configs_subfolder: string
  default_sync_data_subfolder: string
  active_display_path: string
  sync_root_label: string
  sync_root_mounted: boolean
  available_folders: string[]
  custom_storage_mounted: boolean
  custom_storage_label: string
  custom_available_folders: string[]
  managed_files: StorageFileInfo[]
  local_only_files: string[]
  icloud_stubs: string[]
}

export interface StoragePreviewResponse {
  mode: 'local' | 'sync_root' | 'custom_root'
  configs_subfolder: string
  custom_path?: string | null
  target_display_path: string
  target_exists: boolean
  same_as_current: boolean
  target_files: StorageFileInfo[]
  current_files: StorageFileInfo[]
  icloud_stubs: string[]
  has_conflict: boolean
}

export interface StorageUpdateResponse extends StorageStatusResponse {
  conflict?: boolean
  preview?: StoragePreviewResponse
  copied_files: string[]
  removed_source_files?: string[]
  strategy_applied: string
  sync_settings?: {
    icloud_subfolder: string
    sync_root_label?: string
    inbox_display_path: string
    inbox_mounted: boolean
    available_folders: string[]
    watch_downloads: boolean
    downloads_prefix: string
    downloads_mounted: boolean
    xml_replace_window: boolean
    xml_replace_window_days: number
  } | null
}

export interface StorageBrowseFolder {
  name: string
  subpath: string
  has_configs: boolean
}

export interface StorageBrowseResponse {
  root_kind: 'sync_root' | 'custom_root'
  root_label: string
  subpath: string
  display_path: string
  parent_subpath: string
  can_go_up: boolean
  can_select_current: boolean
  folders: StorageBrowseFolder[]
  current_config_files: string[]
}

export interface BackendClientConfig {
  apiBase: string
  token: string
}

interface RawBackendConfig {
  apiBase?: string
  api_base?: string
  token?: string
}

let backendConfig: BackendClientConfig = { apiBase: '', token: '' }
let initPromise: Promise<BackendClientConfig> | null = null

function normalizeApiBase(raw: string | undefined | null): string {
  return (raw ?? '').trim().replace(/\/+$/, '')
}

/**
 * Initialize backend base URL and per-launch auth token.
 * In Tauri desktop mode, fetches `{ apiBase, token }` from Rust via `invoke('get_backend_config')`.
 * In standard browser mode, uses same-origin relative paths (`apiBase = ''`) and no token.
 */
export function initBackendClient(force = false): Promise<BackendClientConfig> {
  if (!force && initPromise) {
    return initPromise
  }

  initPromise = (async () => {
    if (!isTauri()) {
      backendConfig = { apiBase: '', token: '' }
      return backendConfig
    }
    try {
      const raw = await invoke<RawBackendConfig>('get_backend_config')
      backendConfig = {
        apiBase: normalizeApiBase(raw?.apiBase ?? raw?.api_base ?? ''),
        token: (raw?.token ?? '').trim(),
      }
      return backendConfig
    } catch (err) {
      initPromise = null
      throw err
    }
  })()

  return initPromise
}

/** Return the currently resolved backend client configuration. */
export function getBackendConfig(): BackendClientConfig {
  return { ...backendConfig }
}

/** Reset cached backend configuration (intended for unit tests). */
export function resetBackendClient(): void {
  backendConfig = { apiBase: '', token: '' }
  initPromise = null
}

/** Resolve a relative API path against the configured backend base URL. */
export function buildApiUrl(path: string): string {
  if (path.startsWith('//')) {
    throw new Error('Protocol-relative API URLs are not allowed.')
  }
  if (/^https?:\/\//i.test(path)) {
    return path
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return backendConfig.apiBase ? `${backendConfig.apiBase}${normalizedPath}` : normalizedPath
}

function isSameBackendOrigin(targetUrl: string): boolean {
  try {
    const baseOrigin = backendConfig.apiBase
      ? new URL(backendConfig.apiBase).origin
      : window.location.origin
    return new URL(targetUrl, baseOrigin).origin === baseOrigin
  } catch {
    return false
  }
}

/**
 * Execute a `fetch` against the backend API, ensuring `initBackendClient()` has
 * resolved and attaching `apiBase` + `X-Corbase-Token` only for matching backend origin.
 */
export async function backendFetch(url: string, init?: RequestInit): Promise<Response> {
  await initBackendClient()
  const targetUrl = buildApiUrl(url)
  const headers = new Headers(init?.headers)
  if (backendConfig.token && isSameBackendOrigin(targetUrl) && !headers.has('X-Corbase-Token')) {
    headers.set('X-Corbase-Token', backendConfig.token)
  }
  return fetch(targetUrl, { ...init, headers })
}

export class ApiHttpError extends Error {
  status: number
  detail?: string

  constructor(status: number, message: string, detail?: string) {
    super(message)
    this.name = 'ApiHttpError'
    this.status = status
    this.detail = detail
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await backendFetch(url, init)
  if (!res.ok) {
    const text = await res.text()
    let detail: string | undefined
    try {
      const parsed = JSON.parse(text) as { detail?: unknown }
      if (typeof parsed?.detail === 'string' && parsed.detail.trim()) {
        detail = parsed.detail.trim()
      }
    } catch {
      // plain-text error body
    }
    throw new ApiHttpError(res.status, text || `HTTP ${res.status}`, detail)
  }
  return res.json() as Promise<T>
}

export interface BackupFileInfo {
  filename: string
  size_bytes: number
  created_at: string
  encrypted?: boolean
  kind?: 'full' | 'database'
}

export interface BackupsListResponse {
  backups_dir: string
  db_path: string
  db_size_bytes: number
  backups: BackupFileInfo[]
}

export interface CreateBackupResponse {
  backup: BackupFileInfo & { path: string; pruned: string[] }
  backups: BackupFileInfo[]
}

export interface RestoreBackupResponse {
  restored: boolean
  filename: string
  safety_backup: string | null
  sample_rows: number
  workout_rows: number
  restored_configs?: string[]
  encrypted?: boolean
}

export interface ResetAllDataResponse {
  reset: boolean
  deleted_local_files: string[]
  deleted_backups: number
  backups_preserved?: boolean
  deleted_synced_files: string[]
  synced_configs_preserved: boolean
}

export const api = {
  getCategories: (lang: Lang = 'en') =>
    fetchJson<{ categories: CategoryGroup[] }>(`/api/categories?lang=${lang}`),
  getSummary: (lang: Lang = 'en', asOf?: string) => {
    const qs = new URLSearchParams({ lang })
    if (asOf) qs.set('as_of', asOf)
    return fetchJson<SummaryResponse>(`/api/summary?${qs}`)
  },
  getMetricDetail: (shortKey: string, lang: Lang = 'en') =>
    fetchJson<MetricDetailResponse>(`/api/metrics/${encodeURIComponent(shortKey)}?lang=${lang}`),
  getMetricSeries: (
    shortKey: string,
    range: TimeRange,
    lang: Lang = 'en',
    end?: string,
    signal?: AbortSignal,
  ) => {
    const qs = new URLSearchParams({ range, lang })
    if (end) qs.set('end', end)
    return fetchJson<MetricSeriesResponse>(`/api/metrics/${encodeURIComponent(shortKey)}/series?${qs}`, {
      signal,
    })
  },
  getSleepRhythm: (days: 14 | 30 = 14, end?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ days: String(days) })
    if (end) qs.set('end', end)
    return fetchJson<SleepRhythmResponse>(`/api/sleep/rhythm?${qs}`, { signal })
  },
  getIngestStatus: () => fetchJson<IngestStatusResponse>('/api/ingest/status'),
  scanIngestNow: () =>
    fetchJson<{
      scanned_at: string | null
      files_processed: number
      rows_inserted: number
      workouts_upserted: number
      results: Record<string, unknown>[]
      ignored_files: { source: string; filename: string }[]
      icloud_stubs: string[]
    }>('/api/ingest/scan', { method: 'POST' }),
  updateSyncSettings: (patch: {
    icloud_subfolder?: string
    watch_icloud?: boolean
    watch_custom_folder?: boolean
    custom_sync_path?: string
    watch_downloads?: boolean
    downloads_prefix?: string
    xml_replace_window?: boolean
    xml_replace_window_days?: number
  }) =>
    fetchJson<{
      icloud_subfolder: string
      sync_root_label?: string
      inbox_display_path: string
      inbox_mounted: boolean
      available_folders: string[]
      watch_icloud?: boolean
      icloud_available?: boolean
      corbase_icloud_mounted?: boolean
      watch_custom_folder?: boolean
      custom_sync_path?: string
      custom_sync_mounted?: boolean
      watch_downloads: boolean
      downloads_prefix: string
      downloads_mounted: boolean
      xml_replace_window: boolean
      xml_replace_window_days: number
    }>('/api/ingest/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  reimportXml: (opts?: { replace_window?: boolean; replace_window_days?: number }) =>
    fetchJson<{ status: string; replace_window_days: number | null; xml_file_path: string }>(
      '/api/ingest/reimport-xml',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts ?? {}),
      },
    ),
  uploadExport: async (
    file: File,
    opts?: { replace_window?: boolean; replace_window_days?: number },
  ) => {
    const fd = new FormData()
    fd.append('file', file)
    if (opts?.replace_window !== undefined) {
      fd.append('replace_window', String(opts.replace_window))
    }
    if (opts?.replace_window_days !== undefined) {
      fd.append('replace_window_days', String(opts.replace_window_days))
    }
    return fetchJson<{ ingest: Record<string, unknown> }>('/api/ingest/upload', {
      method: 'POST',
      body: fd,
    })
  },
  uploadExportPath: (
    path: string,
    opts?: { replace_window?: boolean; replace_window_days?: number },
  ) =>
    fetchJson<{ ingest: Record<string, unknown> }>('/api/ingest/upload-path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path,
        ...(opts?.replace_window !== undefined ? { replace_window: opts.replace_window } : {}),
        ...(opts?.replace_window_days !== undefined ? { replace_window_days: opts.replace_window_days } : {}),
      }),
    }),
  recomputeAnalytics: () => fetchJson<Record<string, unknown>>('/api/analytics/recompute', { method: 'POST' }),
  streamAiChat: (
    body: {
      session_id: string | null
      message: string
      context: Record<string, unknown>
      lang: Lang
      provider?: AiProviderId
      model?: string
    },
    signal?: AbortSignal,
  ) =>
    backendFetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify(body),
    }),
  pullOllamaModelStream: (
    body: { model: string; base_url?: string; allow_lan?: boolean },
    signal?: AbortSignal,
  ) =>
    backendFetch('/api/ai/ollama/pull', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify(body),
    }),
  deleteOllamaModels: (body: { models: string[]; base_url?: string; allow_lan?: boolean }) =>
    fetchJson<AiOllamaDeleteResponse>('/api/ai/ollama/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  listSessions: () => fetchJson<{ sessions: ChatSession[] }>('/api/ai/sessions'),
  getSession: (id: string) =>
    fetchJson<{ session: ChatSession; messages: ChatMessage[] }>(
      `/api/ai/sessions/${encodeURIComponent(id)}`,
    ),
  deleteSession: (id: string) =>
    fetchJson<{ deleted: boolean }>(`/api/ai/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  deleteAllSessions: () => fetchJson<{ deleted: number }>('/api/ai/sessions', { method: 'DELETE' }),
  getAiSettings: () => fetchJson<AiSettingsResponse>('/api/ai/settings'),
  getAiHardware: () => fetchJson<AiHardwareInfo>('/api/ai/hardware'),
  listAiModels: (refresh = false, provider?: AiProviderId) => {
    const qs = new URLSearchParams()
    if (refresh) qs.set('refresh', 'true')
    if (provider) qs.set('provider', provider)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return fetchJson<{
      provider?: AiProviderId
      source: 'live' | 'fallback'
      reachable?: boolean
      models: AiModelOption[]
      default_enabled?: string[]
      error?: string
    }>(`/api/ai/models${suffix}`)
  },
  updateAiSettings: (patch: {
    provider?: AiProviderId
    active_provider?: AiProviderId
    set_active?: boolean
    api_key?: string
    clear_api_key?: boolean
    base_url?: string
    num_ctx?: number
    clear_num_ctx?: boolean
    allow_lan?: boolean
    local_only_lock?: boolean
    model?: string
    enabled_models?: string[]
    response_style?: 'concise' | 'detailed'
    share_journal_with_ai?: boolean
  }) =>
    fetchJson<AiSettingsResponse>('/api/ai/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  updateAiQuickPrompts: (payload: AiQuickPromptsPrefs) =>
    fetchJson<{ quick_prompts: AiQuickPromptsPrefs }>('/api/ai/quick-prompts', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  resetAiQuickPrompts: () =>
    fetchJson<{ quick_prompts: AiQuickPromptsPrefs }>('/api/ai/quick-prompts/reset', {
      method: 'POST',
    }),
  testAiConnection: (opts?: {
    provider?: AiProviderId
    api_key?: string
    base_url?: string
    model?: string
    allow_lan?: boolean
  }) =>
    fetchJson<AiTestResponse>('/api/ai/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(opts ?? {}),
    }),
  getAthleteConfig: () =>
    fetchJson<{ path: string; config: AthleteConfig; observed_max_hr?: ObservedMaxHrHint | null }>(
      '/api/config/athlete',
    ),
  updateAthleteConfig: (config: AthleteConfig, recompute = false) =>
    fetchJson<{ saved: boolean; path: string; config: AthleteConfig; analytics: Record<string, unknown> | null }>(
      '/api/config/athlete',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config, recompute }),
      },
    ),
  getUiPreferences: () => fetchJson<UiPreferencesResponse>('/api/config/ui'),
  getDashboardConfig: () => fetchJson<DashboardConfigResponse>('/api/config/dashboard'),
  updateDashboardConfig: (payload: {
    profile_preset?: ProfilePresetId | null
    clear_profile_preset?: boolean
    dashboards?: DashboardTabConfig[]
    active_dashboard_id?: string | null
    summary_layout?: SummaryLayoutConfig
    reset_layout?: boolean
    onboarding_completed?: boolean
  }) =>
    fetchJson<DashboardConfigResponse>('/api/config/dashboard', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateUiPreferences: (payload: { theme?: ThemePreference; lang?: Lang; units?: UnitPreferences }) =>
    fetchJson<UiPreferencesResponse>('/api/config/ui', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  getStorageConfig: () => fetchJson<StorageStatusResponse>('/api/config/storage'),
  previewStorageConfig: (body: {
    mode: 'local' | 'sync_root' | 'custom_root'
    configs_subfolder?: string
    custom_path?: string
  }) =>
    fetchJson<StoragePreviewResponse>('/api/config/storage/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  updateStorageConfig: async (body: {
    mode: 'local' | 'sync_root' | 'custom_root'
    configs_subfolder?: string
    custom_path?: string
    strategy?: 'auto' | 'copy_to_target' | 'use_existing' | 'overwrite_target'
    set_sync_data_subfolder?: string
  }): Promise<StorageUpdateResponse> => {
    const res = await backendFetch('/api/config/storage', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (res.status === 409) {
      const payload = (await res.json()) as { detail?: string; preview: StoragePreviewResponse }
      return {
        conflict: true,
        preview: payload.preview,
        mode: body.mode,
        configs_subfolder: payload.preview.configs_subfolder,
        custom_path: payload.preview.custom_path ?? body.custom_path ?? null,
        default_configs_subfolder: 'Corbase/Configs',
        default_sync_data_subfolder: 'Corbase/Sync Data',
        active_display_path: '',
        sync_root_label: '',
        sync_root_mounted: true,
        available_folders: [],
        custom_storage_mounted: false,
        custom_storage_label: 'Custom Folder',
        custom_available_folders: [],
        managed_files: [],
        local_only_files: [],
        icloud_stubs: payload.preview.icloud_stubs ?? [],
        copied_files: [],
        removed_source_files: [],
        strategy_applied: 'conflict',
      }
    }
    if (!res.ok) {
      const text = await res.text()
      throw new Error(text || `HTTP ${res.status}`)
    }
    return res.json() as Promise<StorageUpdateResponse>
  },
  browseStorageDir: (root: 'sync_root' | 'custom_root', path = '') => {
    const qs = new URLSearchParams({ root, path })
    return fetchJson<StorageBrowseResponse>(`/api/config/storage/browse?${qs}`)
  },
  createStorageDir: (body: { root: 'sync_root' | 'custom_root'; parent_path?: string; name: string }) =>
    fetchJson<StorageBrowseResponse>('/api/config/storage/mkdir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  getJournal: () => fetchJson<JournalStateResponse>('/api/journal'),
  saveJournalEntry: (
    day: string,
    body: { tags: string[]; note: string; share_with_ai: boolean },
  ) =>
    fetchJson<{
      day: string
      entry: JournalEntry | null
      frequent_tag_ids: string[]
    }>(`/api/journal/entries/${encodeURIComponent(day)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  deleteJournalEntry: (day: string) =>
    fetchJson<{ deleted: boolean; frequent_tag_ids: string[] }>(
      `/api/journal/entries/${encodeURIComponent(day)}`,
      { method: 'DELETE' },
    ),
  createJournalTag: (body: {
    label_en: string
    label_ru: string
    category: string
    sentiment: JournalSentiment
    private?: boolean
  }) =>
    fetchJson<{ tag: JournalTag; tags: JournalTag[] }>('/api/journal/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  updateJournalTag: (
    tagId: string,
    patch: {
      label_en?: string
      label_ru?: string
      category?: string
      sentiment?: JournalSentiment
      private?: boolean
    },
  ) =>
    fetchJson<{ tag: JournalTag; tags: JournalTag[] }>(
      `/api/journal/tags/${encodeURIComponent(tagId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
    ),
  deleteJournalTag: (tagId: string, purgeEntries = false) =>
    fetchJson<{
      deleted: boolean
      tags: JournalTag[]
      entries: Record<string, JournalEntry>
      frequent_tag_ids: string[]
    }>(`/api/journal/tags/${encodeURIComponent(tagId)}?purge_entries=${purgeEntries}`, {
      method: 'DELETE',
    }),
  resetJournalTags: (replace = false) =>
    fetchJson<{ categories?: JournalCategory[]; tags: JournalTag[] }>(
      `/api/journal/tags/reset?replace=${replace}`,
      {
        method: 'POST',
      },
    ),
  createJournalCategory: (body: { name_en: string; name_ru: string }) =>
    fetchJson<{ category: JournalCategory; categories: JournalCategory[] }>(
      '/api/journal/categories',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    ),
  updateJournalCategory: (catId: string, patch: { name_en?: string; name_ru?: string }) =>
    fetchJson<{ category: JournalCategory; categories: JournalCategory[] }>(
      `/api/journal/categories/${encodeURIComponent(catId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
    ),
  deleteJournalCategory: (
    catId: string,
    opts?: { target_category_id?: string; new_name_en?: string; new_name_ru?: string },
  ) => {
    const qs = new URLSearchParams()
    if (opts?.target_category_id) qs.set('target_category_id', opts.target_category_id)
    if (opts?.new_name_en) qs.set('new_name_en', opts.new_name_en)
    if (opts?.new_name_ru) qs.set('new_name_ru', opts.new_name_ru)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return fetchJson<{
      deleted: boolean
      moved_count: number
      target_category_id: string
      categories: JournalCategory[]
      tags: JournalTag[]
    }>(`/api/journal/categories/${encodeURIComponent(catId)}${suffix}`, {
      method: 'DELETE',
    })
  },
  exportJournal: (password?: string) =>
    fetchJson<JournalExportResponse>('/api/journal/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(password ? { password } : {}),
    }),
  importJournal: (
    payload: Record<string, unknown>,
    opts?: { password?: string; mode?: 'merge' | 'replace' },
  ) =>
    fetchJson<{ imported: boolean; state: JournalStateResponse }>('/api/journal/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        payload,
        password: opts?.password,
        mode: opts?.mode ?? 'merge',
      }),
    }),
  getTrainingPlan: (opts?: { start?: string; end?: string; lang?: Lang }) => {
    const qs = new URLSearchParams()
    if (opts?.start) qs.set('start', opts.start)
    if (opts?.end) qs.set('end', opts.end)
    if (opts?.lang) qs.set('lang', opts.lang)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return fetchJson<TrainingPlanResponse>(`/api/plan${suffix}`)
  },
  createPlanSession: (body: PlannedSessionInput) =>
    fetchJson<{ session: PlannedSessionInput & { id: string } }>('/api/plan/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  updatePlanSession: (
    sessionId: string,
    patch: Partial<PlannedSessionInput> & { order?: number },
  ) =>
    fetchJson<{ session: PlannedSessionInput & { id: string } }>(
      `/api/plan/sessions/${encodeURIComponent(sessionId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
    ),
  deletePlanSession: (sessionId: string) =>
    fetchJson<{ deleted: boolean }>(`/api/plan/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }),
  applyTrainingPlan: (body: ApplyPlanRequest) =>
    fetchJson<{
      applied_count: number
      replaced_range: { start: string; end: string } | null
      sessions: (PlannedSessionInput & { id: string })[]
    }>('/api/plan/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  clearPlanRange: (start: string, end: string) => {
    const qs = new URLSearchParams({ start, end })
    return fetchJson<{ deleted_count: number }>(`/api/plan/range?${qs.toString()}`, {
      method: 'DELETE',
    })
  },
  getBackups: () => fetchJson<BackupsListResponse>('/api/backups'),
  createBackup: (password?: string) =>
    fetchJson<CreateBackupResponse>('/api/backups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(password ? { password } : {}),
    }),
  restoreBackup: (filename: string, password?: string) =>
    fetchJson<RestoreBackupResponse>('/api/backups/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename,
        create_safety_backup: true,
        ...(password ? { password } : {}),
      }),
    }),
  deleteBackup: (filename: string) =>
    fetchJson<{ deleted: boolean; filename: string }>(
      `/api/backups/${encodeURIComponent(filename)}`,
      { method: 'DELETE' },
    ),
  resetAllData: (opts: { includeSyncedConfigs: boolean; includeBackups: boolean }) =>
    fetchJson<ResetAllDataResponse>('/api/backups/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        include_synced_configs: opts.includeSyncedConfigs,
        include_backups: opts.includeBackups,
      }),
    }),
}
