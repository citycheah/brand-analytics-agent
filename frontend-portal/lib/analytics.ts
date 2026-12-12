import {
  BRAND_CATALOG,
  type BrandFilterValue,
  type BrandId,
  type BrandSosSov,
  type CreativeItem,
  type FatigueAlertItem,
  type MarketShareProjection,
  type MmmChannelCurve,
  type MmmChannelKey,
  type MmmPanelType,
  type MmmResponse,
  type MmmScenarioId,
  type MmmSimulationChannelRow,
  type MonthlySosSovPoint,
  type PortalThemesResponse,
  type VelocityBreakoutItem,
} from './types';

export interface PlaybookAssessment {
  badge:
    | 'Brand Match Review Needed'
    | 'Competitor Fatigue Window'
    | 'Competitor Whitespace Angle'
    | 'Competitor Benchmark'
    | 'Refresh Opening Hook'
    | 'Tighten Branding & CTA'
    | 'Scale Whitespace Winner'
    | 'Healthy Active Creative';
  tone: 'emerald' | 'amber' | 'rose' | 'neutral';
  actionCallout: string;
  isOwnBrand: boolean;
}

export interface DecisionBriefCard {
  id: 'stance' | 'whitespace' | 'wearout';
  title: string;
  headline: string;
  detail: string;
  tone: 'emerald' | 'amber' | 'rose' | 'neutral';
  metricLabel: string;
  metricValue: string;
}

export function formatCurrency(value: number, compact = false): string {
  if (compact) {
    const sign = value < 0 ? '-' : '';
    const absVal = Math.abs(value);
    if (absVal >= 1_000_000) {
      return `${sign}$${(absVal / 1_000_000).toFixed(2)}M`;
    }
    if (absVal >= 1_000) {
      return `${sign}$${(absVal / 1_000).toFixed(0)}k`;
    }
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatCompactNumber(value: number): string {
  if (Math.abs(value) >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(1)}B`;
  }
  if (Math.abs(value) >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  if (Math.abs(value) >= 1_000) {
    return `${(value / 1_000).toFixed(1)}k`;
  }
  return String(Math.round(value));
}

export function formatSignedPct(value: number, digits = 1): string {
  const prefix = value > 0 ? '+' : '';
  return `${prefix}${value.toFixed(digits)}%`;
}

/**
 * Matches OEM brand or sub-brand labels (e.g., BMW M, Mercedes-AMG, Audi Sport, Porsche Motorsport)
 * cleanly against the selected brand filter.
 */
export function matchesBrandOrSubBrand(
  item: { brand_id?: string; sub_brand_label?: string; channel_name?: string },
  selectedBrand: BrandFilterValue
): boolean {
  if (selectedBrand === 'all') {
    return true;
  }
  if (item.brand_id === selectedBrand) {
    return true;
  }
  const meta = BRAND_CATALOG[selectedBrand];
  const haystacks = [item.sub_brand_label ?? '', item.channel_name ?? '']
    .join(' ')
    .toLowerCase();
  return meta.subBrands.some((sb) => haystacks.includes(sb.toLowerCase()));
}

export interface SosSovTrendRow {
  period: string;
  label: string;
  bmw_sos?: number;
  bmw_sov?: number;
  mercedes_sos?: number;
  mercedes_sov?: number;
  audi_sos?: number;
  audi_sov?: number;
  porsche_sos?: number;
  porsche_sov?: number;
}

export interface FatigueYoutubeBridge {
  label: string;
  subLabel: string;
  targetPath: string;
  matchedBreakout?: VelocityBreakoutItem;
}

export interface MmmScenarioResolution {
  label: string;
  targetBudgetUsd: number;
  optimize: boolean;
  proposedSpendByChannel?: Record<MmmChannelKey, number>;
}

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function formatPeriodLabel(
  periodKey: string,
  granularity: 'monthly' | 'quarterly'
): string {
  if (granularity === 'quarterly') {
    return periodKey.replace('-', ' ');
  }
  const [y, m] = periodKey.split('-');
  const monthIdx = Number(m) - 1;
  if (!y || Number.isNaN(monthIdx) || monthIdx < 0 || monthIdx > 11) {
    return periodKey;
  }
  return `${SHORT_MONTH_NAMES[monthIdx]} ${y.slice(-2)}`;
}

/**
 * Computes the 3 executive Decision Brief cards for Step 2 (Market Share & Themes).
 */
export function buildDecisionBrief(
  data: PortalThemesResponse,
  myBrandId: BrandId,
  _selectedBrandFilter: BrandFilterValue,
  _breakouts: VelocityBreakoutItem[]
): DecisionBriefCard[] {
  const brands = data.sos_sov.brands;
  if (brands.length === 0) {
    return [];
  }

  const rankedBrands = [...brands].sort((a, b) => b.spend_usd - a.spend_usd);
  const myBrandRow =
    rankedBrands.find((b) => b.brand_id === myBrandId) ?? rankedBrands[0];
  const myRank = Math.max(
    1,
    rankedBrands.findIndex((b) => b.brand_id === myBrandRow.brand_id) + 1
  );
  const competitors = rankedBrands.filter(
    (b) => b.brand_id !== myBrandRow.brand_id
  );
  const focalCompetitor = competitors[0] ?? myBrandRow;
  const focalRole = myRank === 1 ? '#2 Challenger' : '#1 Spend Leader';

  const myGap = myBrandRow.sov_pct - myBrandRow.sos_pct;
  const stanceTone: 'emerald' | 'amber' | 'rose' =
    myGap >= 0.8 ? 'emerald' : myGap <= -1.2 ? 'rose' : 'amber';

  const stanceCard: DecisionBriefCard = {
    id: 'stance',
    title: `${myBrandRow.brand_name} vs. ${focalCompetitor.brand_name} (${focalRole})`,
    headline: `Rank #${myRank} of ${rankedBrands.length} in ${data.sos_sov.country_name} · ${
      myGap >= 0 ? 'Voice Efficiency Lead' : 'SOV Deficit'
    }`,
    detail: `${myBrandRow.brand_name} holds ${myBrandRow.sos_pct.toFixed(1)}% SOS / ${myBrandRow.sov_pct.toFixed(1)}% SOV vs. ${focalCompetitor.brand_name} (${focalCompetitor.sos_pct.toFixed(1)}% SOS / ${focalCompetitor.sov_pct.toFixed(1)}% SOV).`,
    tone: stanceTone,
    metricLabel: 'SOV − SOS Gap',
    metricValue: `${myGap >= 0 ? '+' : ''}${myGap.toFixed(1)} pp`,
  };

  // Shared category theme opportunity (excludes rival brand-exclusive themes)
  const myName = BRAND_CATALOG[myBrandId].name;
  const brandPrefixRe = /^(BMW|Mercedes-Benz|Audi|Porsche)\s/i;
  const sharedThemes = data.themes_and_fatigue.themes.filter(
    (t) => !brandPrefixRe.test(t.theme_label)
  );
  const nonRivalThemes = data.themes_and_fatigue.themes.filter(
    (t) => !brandPrefixRe.test(t.theme_label) || t.theme_label.startsWith(`${myName} `)
  );
  const candidateThemes =
    sharedThemes.length > 0
      ? sharedThemes
      : nonRivalThemes.length > 0
        ? nonRivalThemes
        : data.themes_and_fatigue.themes;

  const sortedThemes = [...candidateThemes].sort((a, b) => {
    const aMine = a.brand_counts[myBrandId] ?? 0;
    const bMine = b.brand_counts[myBrandId] ?? 0;
    if (aMine !== bMine) return aMine - bMine;
    return b.share_of_spend_pct - a.share_of_spend_pct;
  });
  const topOpportunity = sortedThemes[0];

  const whitespaceCard: DecisionBriefCard = {
    id: 'whitespace',
    title: 'Category Theme Opportunity',
    headline: topOpportunity
      ? topOpportunity.theme_label
      : 'No shared theme detected',
    detail: topOpportunity
      ? `Competitors invest ${formatCurrency(topOpportunity.total_spend_usd, true)} (${topOpportunity.share_of_spend_pct.toFixed(1)}% of ${data.sos_sov.country_name} spend) here; ${myBrandRow.brand_name} currently has ${topOpportunity.brand_counts[myBrandId] ?? 0} active ads.`
      : 'Expand market or date scope to detect category theme opportunities.',
    tone: 'amber',
    metricLabel: 'Category Share',
    metricValue: topOpportunity
      ? `${topOpportunity.share_of_spend_pct.toFixed(1)}% Market Spend`
      : '—',
  };

  // Own-brand wearout spend at risk + secondary competitor window
  const myUrgent = data.themes_and_fatigue.fatigue_alerts.filter(
    (f) => f.brand_id === myBrandId && f.status !== 'healthy'
  );
  const myCriticalCount = myUrgent.filter((f) => f.status === 'critical').length;
  const myRiskSpend = myUrgent.reduce(
    (acc, f) => acc + f.weekly_spend_at_risk_usd,
    0
  );
  const worstOwn = [...myUrgent].sort(
    (a, b) => b.wearout_score - a.wearout_score
  )[0];

  const topRivalAlert = [...data.themes_and_fatigue.fatigue_alerts]
    .filter((f) => f.brand_id !== myBrandId && f.status !== 'healthy')
    .sort((a, b) => b.weekly_spend_at_risk_usd - a.weekly_spend_at_risk_usd)[0];

  const ownDetail = worstOwn
    ? `Top priority: #${worstOwn.short_asset_id} (${worstOwn.theme_label}) dropped ${Math.abs(
        worstOwn.decay_pct
      ).toFixed(0)}% from peak over ${worstOwn.active_weeks}w.`
    : `${myBrandRow.brand_name} active rotation is holding impression decay within guardrails.`;
  const rivalWindow = topRivalAlert
    ? ` Competitor window: ${topRivalAlert.brand_name} has ${formatCurrency(topRivalAlert.weekly_spend_at_risk_usd, true)}/wk fatiguing in "${topRivalAlert.theme_label}".`
    : '';

  const wearoutCard: DecisionBriefCard = {
    id: 'wearout',
    title: `${myBrandRow.brand_name} Wearout Risk`,
    headline:
      myUrgent.length > 0
        ? `${formatCurrency(myRiskSpend, true)}/wk across ${myUrgent.length} ${myBrandRow.brand_name} decaying ads`
        : `Zero urgent wearout alerts for ${myBrandRow.brand_name}`,
    detail: `${ownDetail}${rivalWindow}`,
    tone:
      myCriticalCount > 0 ? 'rose' : myUrgent.length > 0 ? 'amber' : 'emerald',
    metricLabel: 'My Brand Queue',
    metricValue: `${myCriticalCount} critical / ${myUrgent.length} total`,
  };

  return [stanceCard, whitespaceCard, wearoutCard];
}

/**
 * Aggregates monthly SOS/SOV series into monthly or quarterly chronological trend points
 * using spend- and impression-weighted period totals (never averaged percentages).
 */
export function aggregateSosSovTrends(
  monthlySeries: MonthlySosSovPoint[],
  granularity: 'monthly' | 'quarterly'
): SosSovTrendRow[] {
  if (!monthlySeries.length) return [];

  const buckets = new Map<
    string,
    {
      totalSpend: number;
      totalImpr: number;
      byBrand: Partial<Record<BrandId, { spend: number; impr: number }>>;
    }
  >();

  for (const pt of monthlySeries) {
    const ym = String(pt.month_start ?? '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(ym)) continue;
    let periodKey = ym;
    if (granularity === 'quarterly') {
      const year = ym.slice(0, 4);
      const month = Number(ym.slice(5, 7));
      const quarter = Math.floor((Math.max(1, month) - 1) / 3) + 1;
      periodKey = `${year}-Q${quarter}`;
    }

    const bucket = buckets.get(periodKey) ?? {
      totalSpend: 0,
      totalImpr: 0,
      byBrand: {},
    };
    const spend = Number(pt.spend_usd ?? 0);
    const impr = Number(pt.impressions ?? 0);
    bucket.totalSpend += spend;
    bucket.totalImpr += impr;
    const prev = bucket.byBrand[pt.brand_id] ?? { spend: 0, impr: 0 };
    prev.spend += spend;
    prev.impr += impr;
    bucket.byBrand[pt.brand_id] = prev;
    buckets.set(periodKey, bucket);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, bucket]) => {
      const row: SosSovTrendRow = {
        period,
        label: formatPeriodLabel(period, granularity),
      };
      const brands: BrandId[] = ['bmw', 'mercedes', 'audi', 'porsche'];
      for (const bid of brands) {
        const entry = bucket.byBrand[bid];
        if (!entry) continue;
        const sos =
          bucket.totalSpend > 0
            ? Number(((100 * entry.spend) / bucket.totalSpend).toFixed(1))
            : 0;
        const sov =
          bucket.totalImpr > 0
            ? Number(((100 * entry.impr) / bucket.totalImpr).toFixed(1))
            : 0;
        row[`${bid}_sos`] = sos;
        row[`${bid}_sov`] = sov;
      }
      return row;
    });
}

/**
 * Pairs a fatigued paid creative alert with the strongest matching EU-Wide organic YouTube signal.
 */
export function pairFatigueWithYoutubeSignal(
  alert: FatigueAlertItem,
  breakouts: VelocityBreakoutItem[],
  myBrandId: BrandId
): FatigueYoutubeBridge {
  const brandBreakouts = breakouts
    .filter((b) => b.brand_id === alert.brand_id)
    .sort((a, b) => b.velocity_multiplier - a.velocity_multiplier);

  const exactTheme = brandBreakouts.find(
    (b) => b.theme_label === alert.theme_label
  );
  const matched = exactTheme ?? brandBreakouts[0];
  const isOwn = alert.brand_id === myBrandId;

  if (isOwn) {
    if (matched) {
      return {
        label: `Refresh Hook (${matched.velocity_multiplier.toFixed(1)}x YT)`,
        subLabel: matched.title,
        targetPath: `/creatives?brand_id=${myBrandId}&fatigue_status=at_risk`,
        matchedBreakout: matched,
      };
    }
    return {
      label: 'Audit Fatigued Hook',
      subLabel: `Inspect ${alert.theme_label} creatives`,
      targetPath: `/creatives?brand_id=${myBrandId}&fatigue_status=at_risk`,
    };
  }

  return {
    label: 'Counter Rival Decay',
    subLabel: matched
      ? `${alert.brand_name} ${matched.velocity_multiplier.toFixed(1)}x YT signal`
      : `${alert.brand_name} decaying in ${alert.theme_label}`,
    targetPath: `/creatives?brand_id=${myBrandId}`,
    matchedBreakout: matched,
  };
}

/**
 * Projects market SOS% and constant-CPM directional SOV% from MMM spend scaling (m = S_sim / S_base).
 */
export function projectMarketShareFromMmm(
  mmmBaselineWeeklyUsd: number,
  mmmSimulatedWeeklyUsd: number,
  sosSovBrands: BrandSosSov[],
  myBrandId: BrandId
): MarketShareProjection | null {
  const myBrand = sosSovBrands.find((b) => b.brand_id === myBrandId);
  if (!myBrand) return null;

  const totalSpend = sosSovBrands.reduce((acc, b) => acc + b.spend_usd, 0);
  const totalImpr = sosSovBrands.reduce((acc, b) => acc + b.impressions, 0);
  if (totalSpend <= 0 || totalImpr <= 0) return null;

  const baselineSosPct = Number(myBrand.sos_pct.toFixed(1));
  const baselineSovPct = Number(myBrand.sov_pct.toFixed(1));
  const m =
    mmmBaselineWeeklyUsd > 0 && mmmSimulatedWeeklyUsd >= 0
      ? mmmSimulatedWeeklyUsd / mmmBaselineWeeklyUsd
      : 1.0;

  if (Math.abs(m - 1.0) < 1e-6) {
    return {
      baselineSosPct,
      projectedSosPct: baselineSosPct,
      sosDeltaPp: 0,
      baselineSovPct,
      estimatedSovPct: baselineSovPct,
      sovDeltaPp: 0,
    };
  }

  const rivalSpend = Math.max(0, totalSpend - myBrand.spend_usd);
  const rivalImpr = Math.max(0, totalImpr - myBrand.impressions);
  const simBrandSpend = myBrand.spend_usd * m;
  const simBrandImpr = myBrand.impressions * m;

  const projectedSosPct = Number(
    ((100 * simBrandSpend) / Math.max(1, simBrandSpend + rivalSpend)).toFixed(1)
  );
  const estimatedSovPct = Number(
    ((100 * simBrandImpr) / Math.max(1, simBrandImpr + rivalImpr)).toFixed(1)
  );

  return {
    baselineSosPct,
    projectedSosPct,
    sosDeltaPp: Number((projectedSosPct - baselineSosPct).toFixed(1)),
    baselineSovPct,
    estimatedSovPct,
    sovDeltaPp: Number((estimatedSovPct - baselineSovPct).toFixed(1)),
  };
}

/**
 * Resolves the 3 strategic MMM scenarios deterministically into weekly budgets or channel allocations.
 */
export function resolveMmmScenario(
  scenarioId: MmmScenarioId,
  mmmData: MmmResponse,
  sosSovBrands: BrandSosSov[],
  myBrandId: BrandId
): MmmScenarioResolution {
  const channelKeys = Object.keys(mmmData.channels) as MmmChannelKey[];
  const baselineTotal =
    mmmData.simulation.baseline_total_spend_usd ||
    channelKeys.reduce(
      (acc, k) => acc + (mmmData.channels[k]?.baseline_spend_usd ?? 0),
      0
    );
  const step = baselineTotal >= 5000 ? 500 : baselineTotal >= 1000 ? 50 : 10;
  const roundStep = (val: number) => Math.round(val / step) * step;

  if (scenarioId === 'close_sov_gap') {
    const sorted = [...sosSovBrands].sort((a, b) => b.spend_usd - a.spend_usd);
    const leader = sorted[0];
    const myBrand = sorted.find((b) => b.brand_id === myBrandId);
    const minTotal = channelKeys.reduce(
      (acc, k) => acc + (mmmData.channels[k]?.min_spend_usd ?? 0),
      0
    );
    const maxTotal = channelKeys.reduce(
      (acc, k) => acc + (mmmData.channels[k]?.max_spend_usd ?? 0),
      0
    );
    const ratio =
      !leader || !myBrand
        ? 1.1
        : myBrand.brand_id === leader.brand_id
          ? 1.1
          : leader.spend_usd / Math.max(myBrand.spend_usd, 1);
    const targetBudgetUsd = Math.min(
      maxTotal || baselineTotal * 2.5,
      Math.max(Math.max(step, minTotal), roundStep(baselineTotal * ratio))
    );
    return {
      label: 'Close Leader Gap',
      targetBudgetUsd,
      optimize: true,
    };
  }

  const baseMap = {} as Record<MmmChannelKey, number>;
  for (const k of channelKeys) {
    baseMap[k] = Math.round(mmmData.channels[k].baseline_spend_usd);
  }

  if (scenarioId === 'reallocate_fatigue') {
    const simRows = mmmData.simulation.channels;
    if (simRows.length >= 2) {
      const mostSaturated = [...simRows].sort(
        (a, b) => b.saturation_pct - a.saturation_pct
      )[0];
      const topMarginal =
        [...simRows]
          .filter((r) => r.channel_key !== mostSaturated.channel_key)
          .sort(
            (a, b) => b.marginal_response_per_usd - a.marginal_response_per_usd
          )[0] ?? simRows[0];

      const satCurve = mmmData.channels[mostSaturated.channel_key];
      const topCurve = mmmData.channels[topMarginal.channel_key];
      const maxPull =
        mostSaturated.baseline_spend_usd - (satCurve?.min_spend_usd ?? 0);
      const maxPush =
        (topCurve?.max_spend_usd ?? mostSaturated.baseline_spend_usd * 2) -
        topMarginal.baseline_spend_usd;
      const rawShift = Math.max(
        0,
        Math.min(mostSaturated.baseline_spend_usd * 0.25, maxPull, maxPush)
      );
      let shiftAmt = roundStep(rawShift);
      if (shiftAmt > rawShift) {
        shiftAmt = Math.floor(rawShift / step) * step;
      }
      if (shiftAmt >= step) {
        baseMap[mostSaturated.channel_key] = Math.round(
          mostSaturated.baseline_spend_usd - shiftAmt
        );
        baseMap[topMarginal.channel_key] = Math.round(
          topMarginal.baseline_spend_usd + shiftAmt
        );
      }
    }
    return {
      label: 'Shift Saturated Spend',
      proposedSpendByChannel: baseMap,
      targetBudgetUsd: Math.round(
        Object.values(baseMap).reduce((acc, v) => acc + v, 0)
      ),
      optimize: false,
    };
  }

  // 'amplify_youtube'
  for (const k of channelKeys) {
    const curve = mmmData.channels[k];
    if (k === 'own_spend_youtube_usd' || k === 'own_spend_tiktok_usd') {
      baseMap[k] = Math.min(
        curve.max_spend_usd,
        roundStep(curve.baseline_spend_usd * 1.2)
      );
    }
  }
  return {
    label: 'Amplify Video (+20%)',
    proposedSpendByChannel: baseMap,
    targetBudgetUsd: Math.round(
      Object.values(baseMap).reduce((acc, v) => acc + v, 0)
    ),
    optimize: false,
  };
}

/**
 * Classifies each creative into its tailored Playbook Badge & Action Callout
 * based on whether it belongs to My Brand (1st-Party), Unverified, or a Competitor.
 */
export function classifyCreativePlaybook(
  item: CreativeItem,
  myBrandId: BrandId
): PlaybookAssessment {
  if (
    item.matched_brand_id === 'Unverified / Other' ||
    (!item.is_verified && item.confidence != null && item.confidence < 0.7)
  ) {
    return {
      badge: 'Brand Match Review Needed',
      tone: 'rose',
      actionCallout:
        'Unverified brand attribution or low AI confidence — inspect logo/badge in frame and apply a human override.',
      isOwnBrand: false,
    };
  }

  const isOwnBrand = item.matched_brand_id === myBrandId;

  if (!isOwnBrand) {
    if (item.fatigue_status === 'critical' || item.wearout_score >= 56) {
      return {
        badge: 'Competitor Fatigue Window',
        tone: 'amber',
        actionCallout: `Rival impression decay at ${item.decay_pct.toFixed(0)}% — launch counter-creative in "${item.theme_label}" while frequency caps tighten.`,
        isOwnBrand: false,
      };
    }
    if (item.whitespace_theme) {
      return {
        badge: 'Competitor Whitespace Angle',
        tone: 'amber',
        actionCallout: `Uncontested rival positioning in "${item.theme_label}" with ${item.format_fit_score}/100 format fit — evaluate test cell.`,
        isOwnBrand: false,
      };
    }
    return {
      badge: 'Competitor Benchmark',
      tone: 'neutral',
      actionCallout: `Benchmark hook (${item.time_to_brand_sec.toFixed(1)}s brand reveal, ${item.cta_clarity_score}/5 CTA clarity) for creative briefing.`,
      isOwnBrand: false,
    };
  }

  // Own brand (1st-Party)
  if (item.fatigue_status === 'critical' || item.wearout_score >= 56) {
    return {
      badge: 'Refresh Opening Hook',
      tone: 'rose',
      actionCallout: `Severe wearout (${item.wearout_score}/100, ${item.decay_pct.toFixed(0)}% decay) — swap first 3s visual hook while keeping core offer.`,
      isOwnBrand: true,
    };
  }
  if (item.time_to_brand_sec > 3.5 || item.cta_clarity_score <= 2) {
    return {
      badge: 'Tighten Branding & CTA',
      tone: 'amber',
      actionCallout: `Brand reveal at ${item.time_to_brand_sec.toFixed(1)}s and CTA clarity ${item.cta_clarity_score}/5 — pull emblem inside 2.5s with explicit dealer CTA.`,
      isOwnBrand: true,
    };
  }
  if (item.whitespace_theme && item.format_fit_score >= 82) {
    return {
      badge: 'Scale Whitespace Winner',
      tone: 'emerald',
      actionCallout: `High format fit (${item.format_fit_score}/100) in low-competition "${item.theme_label}" — strong candidate for incremental ${
        item.country && item.country !== 'All Markets' ? item.country : 'market'
      } budget.`,
      isOwnBrand: true,
    };
  }
  return {
    badge: 'Healthy Active Creative',
    tone: 'emerald',
    actionCallout: `Balanced pacing (${item.wearout_score}/100 wearout) and ${item.cta_clarity_score}/5 CTA clarity — maintain flighting and monitor weekly decay.`,
    isOwnBrand: true,
  };
}

/**
 * Standard Hill diminishing-returns response curve:
 * R(S) = maxContribution * (S^alpha / (S^alpha + K^alpha))
 */
export function evaluateHillResponse(
  spendUsd: number,
  alpha: number,
  halfSaturationK: number,
  maxContribution: number
): number {
  if (spendUsd <= 0) return 0;
  const sA = Math.pow(spendUsd, alpha);
  const kA = Math.pow(halfSaturationK, alpha);
  return maxContribution * (sA / (sA + kA));
}

/**
 * First derivative dR/dS of the Hill curve (marginal response per additional dollar).
 */
export function evaluateHillMarginalResponse(
  spendUsd: number,
  alpha: number,
  halfSaturationK: number,
  maxContribution: number
): number {
  const safeSpend = Math.max(spendUsd, 1_000);
  const sA = Math.pow(safeSpend, alpha);
  const kA = Math.pow(halfSaturationK, alpha);
  const denom = Math.pow(sA + kA, 2);
  return (maxContribution * alpha * kA * Math.pow(safeSpend, alpha - 1)) / denom;
}

/**
 * Evaluates saturation percentage (0..100) on the Hill curve.
 */
export function evaluateHillSaturationPct(
  spendUsd: number,
  alpha: number,
  halfSaturationK: number
): number {
  if (spendUsd <= 0) return 0;
  const sA = Math.pow(spendUsd, alpha);
  const kA = Math.pow(halfSaturationK, alpha);
  return (sA / (sA + kA)) * 100;
}

/**
 * Greedy marginal-utility optimizer over bounded channel spend constraints
 * preserving the target total budget while maximizing total Hill contribution.
 */
export function optimizeBudgetAllocation<
  K extends MmmChannelKey = MmmChannelKey,
>(
  channels: Record<K, MmmChannelCurve>,
  totalBudgetUsd: number
): Record<K, number> {
  const keys = Object.keys(channels) as K[];
  const allocation = {} as Record<K, number>;
  for (const k of keys) {
    allocation[k] = channels[k].min_spend_usd;
  }
  if (keys.length === 0) return allocation;

  let allocated = keys.reduce((acc, k) => acc + allocation[k], 0);
  const step = Math.min(
    10_000,
    Math.max(100, Math.round(totalBudgetUsd / 40 / 100) * 100)
  );

  if (totalBudgetUsd <= allocated) {
    const ratio = totalBudgetUsd / Math.max(allocated, 1);
    const roundUnit = step >= 1_000 ? 1_000 : 100;
    for (const k of keys) {
      allocation[k] = Math.round((allocation[k] * ratio) / roundUnit) * roundUnit;
    }
    return allocation;
  }

  let guard = 0;
  while (allocated + step <= totalBudgetUsd && guard < 2000) {
    guard += 1;
    let bestKey: K | null = null;
    let bestMarginal = -1;

    for (const k of keys) {
      const ch = channels[k];
      if (allocation[k] + step > ch.max_spend_usd) continue;
      const marginal = evaluateHillMarginalResponse(
        allocation[k] + step / 2,
        ch.alpha,
        ch.half_saturation_k,
        ch.max_contribution
      );
      if (marginal > bestMarginal) {
        bestMarginal = marginal;
        bestKey = k;
      }
    }

    if (!bestKey) break;
    allocation[bestKey] += step;
    allocated += step;
  }

  const remainder = Math.round(totalBudgetUsd - allocated);
  if (remainder > 0) {
    let bestKey: K = keys[0];
    let bestMarginal = -1;
    for (const k of keys) {
      const ch = channels[k];
      if (allocation[k] + remainder > ch.max_spend_usd) continue;
      const marginal = evaluateHillMarginalResponse(
        allocation[k],
        ch.alpha,
        ch.half_saturation_k,
        ch.max_contribution
      );
      if (marginal > bestMarginal) {
        bestMarginal = marginal;
        bestKey = k;
      }
    }
    allocation[bestKey] += remainder;
  }

  return allocation;
}

/**
 * Computes full MMM simulation channel rows and aggregate outcome lift.
 */
export function computeMmmSimulation<K extends MmmChannelKey = MmmChannelKey>(
  channels: Record<K, MmmChannelCurve>,
  proposedSpend: Partial<Record<K, number>>,
  panelType: MmmPanelType
): {
  baseline_total_spend_usd: number;
  simulated_total_spend_usd: number;
  baseline_total_contribution: number;
  simulated_total_contribution: number;
  expected_outcome_lift_pct: number;
  channels: MmmSimulationChannelRow[];
} {
  const keys = Object.keys(channels) as K[];
  const conversionValueUsd = panelType === 'conversions' ? 420 : 1;

  let baselineTotalSpend = 0;
  let simulatedTotalSpend = 0;
  let baselineTotalContribution = 0;
  let simulatedTotalContribution = 0;

  const rows: MmmSimulationChannelRow[] = keys.map((k) => {
    const ch = channels[k];
    const baseSpend = ch.baseline_spend_usd;
    const propSpend = Math.max(0, proposedSpend[k] ?? baseSpend);

    const baseContrib = evaluateHillResponse(
      baseSpend,
      ch.alpha,
      ch.half_saturation_k,
      ch.max_contribution
    );
    const propContrib = evaluateHillResponse(
      propSpend,
      ch.alpha,
      ch.half_saturation_k,
      ch.max_contribution
    );

    const marginalUnitsPerDollar = evaluateHillMarginalResponse(
      propSpend,
      ch.alpha,
      ch.half_saturation_k,
      ch.max_contribution
    );
    const satPct = evaluateHillSaturationPct(propSpend, ch.alpha, ch.half_saturation_k);
    const deltaSpend = propSpend - baseSpend;
    const deltaPct = baseSpend > 0 ? (deltaSpend / baseSpend) * 100 : 0;

    const roasMean =
      propSpend > 0 ? (propContrib * conversionValueUsd) / propSpend : 0;

    baselineTotalSpend += baseSpend;
    simulatedTotalSpend += propSpend;
    baselineTotalContribution += baseContrib;
    simulatedTotalContribution += propContrib;

    return {
      channel_key: k,
      channel_label: ch.channel_label,
      baseline_spend_usd: baseSpend,
      proposed_spend_usd: propSpend,
      delta_spend_usd: deltaSpend,
      delta_pct: Number(deltaPct.toFixed(1)),
      saturation_pct: Number(satPct.toFixed(1)),
      marginal_response_per_usd: Number((marginalUnitsPerDollar * 1000).toFixed(2)),
      roas_mean: Number(roasMean.toFixed(2)),
      roas_hdi_low: Number((roasMean * 0.84).toFixed(2)),
      roas_hdi_high: Number((roasMean * 1.17).toFixed(2)),
      baseline_contribution: Number(baseContrib.toFixed(1)),
      proposed_contribution: Number(propContrib.toFixed(1)),
    };
  });

  const liftPct =
    baselineTotalContribution > 0
      ? ((simulatedTotalContribution - baselineTotalContribution) /
          baselineTotalContribution) *
        100
      : 0;

  return {
    baseline_total_spend_usd: Math.round(baselineTotalSpend),
    simulated_total_spend_usd: Math.round(simulatedTotalSpend),
    baseline_total_contribution: Number(baselineTotalContribution.toFixed(1)),
    simulated_total_contribution: Number(simulatedTotalContribution.toFixed(1)),
    expected_outcome_lift_pct: Number(liftPct.toFixed(2)),
    channels: rows,
  };
}
