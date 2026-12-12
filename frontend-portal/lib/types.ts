export type BrandId = 'bmw' | 'mercedes' | 'audi' | 'porsche';

export type BrandFilterValue = BrandId | 'all';

export type CountryName = 'Germany' | 'United Kingdom' | 'France';

export type DatePresetId = 'all' | '2026' | '2025' | '2024' | 'h2_2026' | 'q4_2026';

export const DATE_PRESET_MAP: Record<
  DatePresetId,
  { label: string; startMonth?: string; endMonth?: string }
> = {
  all: { label: 'All (2024–2026)' },
  '2026': { label: 'Full Year 2026', startMonth: '2026-01', endMonth: '2026-12' },
  '2025': { label: 'Full Year 2025', startMonth: '2025-01', endMonth: '2025-12' },
  '2024': { label: 'Full Year 2024', startMonth: '2024-01', endMonth: '2024-12' },
  h2_2026: { label: 'H2 2026', startMonth: '2026-07', endMonth: '2026-12' },
  q4_2026: { label: 'Q4 2026', startMonth: '2026-10', endMonth: '2026-12' },
};

export const DATE_PRESET_LIST: Array<{
  id: DatePresetId;
  label: string;
  startMonth?: string;
  endMonth?: string;
}> = (Object.keys(DATE_PRESET_MAP) as DatePresetId[]).map((id) => ({
  id,
  ...DATE_PRESET_MAP[id],
}));

export type FatigueRiskFilter = 'all' | 'at_risk' | 'critical' | 'warning' | 'healthy';

export type CtaBandFilter = 'all' | 'weak' | 'moderate' | 'strong';

export type MmmScenarioId = 'close_sov_gap' | 'reallocate_fatigue' | 'amplify_youtube';

export interface DateWindowSummary {
  start_month: string | null;
  end_month: string | null;
  month_count: number;
}

export interface CoMentionSummary {
  co_mention_occurrences: number;
  total_occurrences: number;
  co_mention_spend_usd: number;
  co_mention_share_pct: number;
  attribution_rule: string;
}

export interface MonthlySosSovPoint {
  month_start: string;
  brand_id: BrandId;
  spend_usd: number;
  impressions: number;
  sos_pct: number;
  sov_pct: number;
}

export interface BrandHighlightOverview {
  brand_id: BrandId;
  country_iso: string;
  country_name: CountryName;
  spend_usd: number;
  impressions: number;
  market_total_spend_usd: number;
  market_total_impressions: number;
  sos_pct: number;
  sov_pct: number;
  efficiency_gap_pp: number;
  active_creatives: number;
  verified_brand_assets: number;
  total_brand_assets: number;
  brand_audit_coverage_pct: number;
  portfolio_verified_assets: number;
  portfolio_total_assets: number;
  portfolio_audit_coverage_pct: number;
  fatigued_count: number;
  wearout_spend_at_risk_usd: number;
  youtube_breakouts_count: number;
  top_breakout_velocity_x: number;
  as_of_date: string;
}

export interface PortalStreamContextPayload {
  my_brand_id: string;
  country: CountryName;
  start_month?: string;
  end_month?: string;
  active_route: string;
}

export interface MarketShareProjection {
  baselineSosPct: number;
  projectedSosPct: number;
  sosDeltaPp: number;
  baselineSovPct: number;
  estimatedSovPct: number;
  sovDeltaPp: number;
}

export type HookType =
  | 'offer_first'
  | 'product_demo'
  | 'brand_story'
  | 'ugc_testimonial'
  | 'problem_agitation'
  | 'unknown';

export type MmmPanelType = 'conversions' | 'google_trends_proxy';

export type MmmPanelRequestType = MmmPanelType | 'auto';

export type DatasetMode = 'real_public' | 'synthetic_dgp';

export type MmmChannelKey =
  | 'own_spend_meta_usd'
  | 'own_spend_youtube_usd'
  | 'own_spend_tiktok_usd'
  | 'own_spend_display_usd';

export interface BrandMeta {
  id: BrandId;
  name: string;
  shortName: string;
  color: string;
  subBrands: string[];
}

export const BRAND_CATALOG: Record<BrandId, BrandMeta> = {
  bmw: {
    id: 'bmw',
    name: 'BMW',
    shortName: 'BMW',
    color: '#2563eb',
    subBrands: ['BMW', 'BMW M', 'BMW i', 'BMW Motorrad'],
  },
  mercedes: {
    id: 'mercedes',
    name: 'Mercedes-Benz',
    shortName: 'Mercedes',
    color: '#0f766e',
    subBrands: ['Mercedes-Benz', 'Mercedes-AMG', 'Mercedes-EQ', 'Maybach'],
  },
  audi: {
    id: 'audi',
    name: 'Audi',
    shortName: 'Audi',
    color: '#d97706',
    subBrands: ['Audi', 'Audi Sport', 'Audi e-tron', 'Audi quattro'],
  },
  porsche: {
    id: 'porsche',
    name: 'Porsche',
    shortName: 'Porsche',
    color: '#be123c',
    subBrands: ['Porsche', 'Porsche Motorsport', 'Porsche E-Performance'],
  },
};

export const BRAND_LIST: BrandMeta[] = Object.values(BRAND_CATALOG);

export const COUNTRY_LIST: CountryName[] = ['Germany', 'United Kingdom', 'France'];

export const HOOK_TYPE_LABELS: Record<HookType, string> = {
  offer_first: 'Offer First',
  product_demo: 'Product Demo',
  brand_story: 'Brand Story',
  ugc_testimonial: 'UGC Testimonial',
  problem_agitation: 'Problem Agitation',
  unknown: 'Unknown',
};

export const CHANNEL_LABELS: Record<MmmChannelKey, string> = {
  own_spend_meta_usd: 'Meta Paid Social',
  own_spend_youtube_usd: 'YouTube Video',
  own_spend_tiktok_usd: 'TikTok Short-Form',
  own_spend_display_usd: 'Programmatic Display',
};

export const CHANNEL_COLORS: Record<MmmChannelKey, string> = {
  own_spend_meta_usd: '#2563eb',
  own_spend_youtube_usd: '#dc2626',
  own_spend_tiktok_usd: '#0d9488',
  own_spend_display_usd: '#7c3aed',
};

export interface PortalOverviewResponse {
  germany_ad_spend_usd: number;
  germany_ad_spend_impressions: number;
  human_verified_accuracy_pct: number;
  audit_coverage_pct: number;
  verified_assets: number;
  total_assets: number;
  active_themes_count: number;
  wearout_alerts_count: number;
  wearout_spend_at_risk_usd: number;
  youtube_breakouts_count: number;
  top_breakout_velocity_x: number;
  as_of_date: string;
  has_conversions_panel?: boolean;
  dataset_mode?: DatasetMode;
  champion_tier?: string;
  active_channels?: MmmChannelKey[];
  brand_highlight?: BrandHighlightOverview;
  date_window?: DateWindowSummary;
}

export interface BrandSosSov {
  brand_id: BrandId;
  brand_name: string;
  spend_usd: number;
  impressions: number;
  sos_pct: number;
  sov_pct: number;
  efficiency_gap_pp: number;
  active_creatives: number;
}

export interface ThemeSummaryItem {
  theme_id: string;
  theme_label: string;
  asset_count: number;
  total_spend_usd: number;
  share_of_spend_pct: number;
  avg_wearout_score: number;
  brand_counts: Record<BrandId, number>;
  whitespace_score: number;
  color: string;
}

export interface JaccardOverlapItem {
  brand_a: BrandId;
  brand_b: BrandId;
  jaccard_index: number;
  shared_themes: string[];
}

export interface ScatterPointItem {
  asset_id: string;
  short_asset_id: string;
  brand_id: BrandId;
  brand_id_raw: string;
  theme_label: string;
  media_type: 'video' | 'image' | 'carousel';
  umap_x: number;
  umap_y: number;
  spend_usd: number;
  wearout_score: number;
}

export interface FatigueAlertItem {
  asset_id: string;
  short_asset_id: string;
  brand_id: BrandId;
  brand_name: string;
  channel: string;
  theme_label: string;
  active_weeks: number;
  peak_weekly_impressions: number;
  recent_weekly_impressions: number;
  decay_pct: number;
  wearout_score: number;
  weekly_spend_at_risk_usd: number;
  status: 'critical' | 'warning' | 'healthy';
}

export interface PortalThemesResponse {
  sos_sov: {
    country_iso: string;
    country_name: CountryName;
    total_spend_usd: number;
    total_impressions: number;
    audit_coverage_pct: number;
    brands: BrandSosSov[];
    monthly_series?: MonthlySosSovPoint[];
    date_window?: DateWindowSummary;
    co_mention_summary?: CoMentionSummary;
  };
  themes_and_fatigue: {
    category_hhi: number;
    hhi_concentration: 'Competitive' | 'Moderately Concentrated' | 'Highly Concentrated';
    themes: ThemeSummaryItem[];
    jaccard_overlaps: JaccardOverlapItem[];
    scatter_points: ScatterPointItem[];
    fatigue_alerts: FatigueAlertItem[];
  };
}

export interface AuditSummary {
  verified_assets: number;
  total_assets: number;
  overridden_assets: number;
  audit_coverage_pct: number;
}

export interface CreativeItem {
  asset_id: string;
  short_asset_id: string;
  matched_brand_id: BrandId | 'Unverified / Other';
  brand_name: string;
  category: string;
  channel: string;
  country: string;
  media_type: 'video' | 'image' | 'carousel';
  aspect_ratio: string;
  theme_label: string;
  hook_type: HookType;
  hook_transcript: string;
  time_to_brand_sec: number;
  cta_clarity_score: number; // 1..5
  format_fit_score: number; // 0..100
  wearout_score: number; // 0..100
  decay_pct: number; // e.g. -48.2
  fatigue_status: 'critical' | 'warning' | 'healthy';
  whitespace_theme: boolean;
  spend_usd: number | null;
  impressions: number | null;
  confidence?: number | null;
  source_connector?: string | null;
  is_verified: boolean;
  is_overridden: boolean;
  last_override?: {
    field_name: 'matched_brand_id' | 'theme_label' | 'category' | 'audit_override';
    ai_value: string;
    human_value: string;
    reviewer: string;
    reason: string;
    updated_at: string;
  };
}

export interface CreativesResponse {
  audit_summary: AuditSummary;
  items: CreativeItem[];
}

export interface OverridePayload {
  target_key_type: 'asset_id';
  target_key_value: string;
  field_name: 'matched_brand_id' | 'theme_label' | 'category';
  human_value: string;
  reviewer: string;
  reason: string;
  ai_value: string;
}

export interface OverrideResponse {
  override_id: string;
  status: string;
  latency_ms?: number;
  updated_item: CreativeItem;
  audit_summary: AuditSummary;
}

export interface MmmCurvePoint {
  spend_usd: number;
  expected_contribution: number;
  lower_hdi: number;
  upper_hdi: number;
}

export interface MmmChannelCurve {
  channel_key: MmmChannelKey;
  channel_label: string;
  alpha: number;
  half_saturation_k: number;
  max_contribution: number;
  baseline_spend_usd: number;
  min_spend_usd: number;
  max_spend_usd: number;
  curve_points: MmmCurvePoint[];
}

export interface MmmThemeAttributionRow {
  theme_label: string;
  attributed_contribution: number;
  contribution_share_pct: number;
  spend_share_pct: number;
  efficiency_index: number;
}

export interface MmmLadderRow {
  tier: string;
  label: string;
  rmse: number;
  mape: number;
  r2: number;
  max_rhat: number | null;
  min_ess: number | null;
  divergences: number | null;
  convergence_passed?: boolean;
  selected: boolean;
}

export interface MmmSimulationChannelRow {
  channel_key: MmmChannelKey;
  channel_label: string;
  baseline_spend_usd: number;
  proposed_spend_usd: number;
  delta_spend_usd: number;
  delta_pct: number;
  saturation_pct: number;
  marginal_response_per_usd: number;
  roas_mean: number;
  roas_hdi_low: number;
  roas_hdi_high: number;
  baseline_contribution: number;
  proposed_contribution: number;
}

export interface MmmSimulationRequest {
  brand_id: BrandId;
  country: string;
  total_budget_usd: number;
  proposed_spend_by_channel: Partial<Record<MmmChannelKey, number>>;
  optimize: boolean;
  panel_type: MmmPanelType;
}

export interface MmmResponse {
  brand_id: BrandId;
  brand_name: string;
  country: string;
  panel_type: MmmPanelType;
  has_conversions_panel?: boolean;
  dataset_mode?: DatasetMode;
  champion_tier?: string;
  active_channels?: MmmChannelKey[];
  artifact_scope?: {
    brand_id?: string;
    country_iso?: string;
    used_fallback_scope?: boolean;
  };
  is_spend_modeled?: boolean;
  roas_claim_blocked: boolean;
  roi_label: string;
  disclaimer: string;
  channels: Record<MmmChannelKey, MmmChannelCurve>;
  theme_attribution: MmmThemeAttributionRow[];
  ladder_comparison: MmmLadderRow[];
  simulation: {
    baseline_total_spend_usd: number;
    simulated_total_spend_usd: number;
    baseline_total_contribution: number;
    simulated_total_contribution: number;
    expected_outcome_lift_pct: number;
    channels: MmmSimulationChannelRow[];
  };
}

export interface VelocityBreakoutItem {
  video_id: string;
  title: string;
  channel_name: string;
  brand_id: BrandId | 'Unverified / Other';
  sub_brand_label: string;
  theme_label: string;
  video_format?: 'YouTube Shorts' | 'Long-Form Video';
  country: CountryName | 'EU-Wide';
  views_7d: number;
  velocity_multiplier: number;
  breakout_probability: number;
  published_days_ago: number;
  predicted_breakout: boolean;
}

export interface PsiFeatureDriftItem {
  feature_name: string;
  psi: number;
  baseline_mean: number;
  current_mean: number;
  status: 'alert' | 'warning' | 'ok';
  window_label: string;
}

export interface FinopsStageBreakdown {
  stage: string;
  model: string;
  calls: number;
  failed_calls: number;
  cost_usd: number;
  avg_latency_ms: number;
}

export interface VisionEvalGate {
  metric_key: 'min_brand_f1' | 'max_fpr' | 'min_hook_accuracy';
  label: string;
  actual: number | null;
  threshold: number;
  operator: '>=' | '<=';
  passed: boolean | null;
}

export interface LakehouseMarketCheck {
  country_iso: string;
  country_name: string;
  total_spend_usd: number;
  total_impressions: number;
  sos_sum_pct: number;
  sov_sum_pct: number;
}

export interface LakehouseHealthSummary {
  markets: string[];
  market_count: number;
  brand_count: number;
  month_count: number;
  start_month: string | null;
  end_month: string | null;
  weekly_delivery_rows: number;
  iso_weeks: number;
  latest_week: string | null;
  total_occurrences: number;
  co_mention_occurrences: number;
  market_checks: LakehouseMarketCheck[];
  attribution_conservation_passed: boolean;
  status: 'healthy' | 'warning';
}

export interface CreativeAuditHealthSummary {
  total_assets: number;
  verified_assets: number;
  quarantined_unverified_assets: number;
  overridden_assets: number;
  audit_coverage_pct: number;
  status: 'healthy' | 'warning';
}

export interface MmmBrandGovernanceRow {
  brand_id: string;
  native_markets: string[];
  fallback_markets: string[];
  champion_tier: string;
  tier3_r2: number | null;
  tier3_mape_pct: number | null;
  tier2_r2: number | null;
  chains: number | null;
  draws: number | null;
  max_rhat: number | null;
  min_ess: number | null;
  divergences: number | null;
  convergence_passed: boolean;
  proxy_guardrail_armed: boolean;
}

export interface MmmGovernanceSummary {
  native_scope_count: number;
  total_target_scopes: number;
  fallback_scope_count: number;
  all_converged: boolean;
  proxy_guardrail_armed: boolean;
  dataset_mode?: DatasetMode;
  brands: MmmBrandGovernanceRow[];
  status: 'healthy' | 'warning';
}

export interface SuiteHealthSummary {
  lakehouse: LakehouseHealthSummary;
  creative_audit: CreativeAuditHealthSummary;
  mmm_governance: MmmGovernanceSummary;
}

export interface VelocityResponse {
  total_scored_videos: number;
  predicted_breakouts: number;
  breakout_queue: VelocityBreakoutItem[];
  suite_health?: SuiteHealthSummary;
  drift_report: {
    evaluated_at: string;
    reference_window: string;
    overall_status?: string;
    mean_psi?: number;
    max_psi?: number;
    alert_threshold?: number;
    total_features_monitored?: number;
    features: PsiFeatureDriftItem[];
  };
  finops_summary: {
    period_label: string;
    total_cost_usd: number;
    total_calls: number;
    failed_calls: number;
    budget_cap_usd: number;
    stages: FinopsStageBreakdown[];
  };
  vision_eval: {
    dataset_name: string;
    evaluated_samples: number;
    positive_cases: number;
    negative_trap_cases: number;
    manifest_present: boolean;
    all_passed: boolean;
    gates: VisionEvalGate[];
  };
}

export interface CopilotNextStepLink {
  label: string;
  path: string;
  step: 2 | 3 | 4;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  nextSteps?: CopilotNextStepLink[];
  streaming?: boolean;
}
