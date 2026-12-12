import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateSosSovTrends,
  buildDecisionBrief,
  classifyCreativePlaybook,
  computeMmmSimulation,
  evaluateHillResponse,
  evaluateHillSaturationPct,
  formatCompactNumber,
  formatCurrency,
  matchesBrandOrSubBrand,
  optimizeBudgetAllocation,
  pairFatigueWithYoutubeSignal,
  projectMarketShareFromMmm,
  resolveMmmScenario,
} from './analytics';
import type {
  CreativeItem,
  MmmChannelCurve,
  MmmChannelKey,
  MmmResponse,
  PortalThemesResponse,
  VelocityBreakoutItem,
} from './types';

test('matchesBrandOrSubBrand matches OEM sub-brands accurately', () => {
  assert.equal(
    matchesBrandOrSubBrand({ brand_id: 'bmw', sub_brand_label: 'BMW M' }, 'bmw'),
    true
  );
  assert.equal(
    matchesBrandOrSubBrand({ sub_brand_label: 'Mercedes-AMG' }, 'mercedes'),
    true
  );
  assert.equal(
    matchesBrandOrSubBrand({ channel_name: 'Audi Sport Official' }, 'audi'),
    true
  );
  assert.equal(
    matchesBrandOrSubBrand(
      { brand_id: 'porsche', sub_brand_label: 'Porsche Motorsport' },
      'bmw'
    ),
    false
  );
  assert.equal(
    matchesBrandOrSubBrand(
      { brand_id: 'porsche', sub_brand_label: 'Porsche Motorsport' },
      'all'
    ),
    true
  );
});

test('classifyCreativePlaybook differentiates My Brand vs Competitor states', () => {
  const baseCreative: CreativeItem = {
    asset_id: 'BMW-DE-1001',
    short_asset_id: '1001',
    matched_brand_id: 'bmw',
    brand_name: 'BMW',
    category: 'EV Performance',
    channel: 'YouTube',
    country: 'Germany',
    media_type: 'video',
    aspect_ratio: '16:9',
    theme_label: 'Charging Ecosystem',
    hook_type: 'product_demo',
    hook_transcript: 'Test hook',
    time_to_brand_sec: 2.1,
    cta_clarity_score: 4,
    format_fit_score: 88,
    wearout_score: 76,
    decay_pct: -45,
    fatigue_status: 'critical',
    whitespace_theme: false,
    spend_usd: 240000,
    impressions: 9200000,
    is_verified: true,
    is_overridden: false,
  };

  const ownFatigued = classifyCreativePlaybook(baseCreative, 'bmw');
  assert.equal(ownFatigued.badge, 'Refresh Opening Hook');
  assert.equal(ownFatigued.isOwnBrand, true);

  const rivalFatigued = classifyCreativePlaybook(baseCreative, 'audi');
  assert.equal(rivalFatigued.badge, 'Competitor Fatigue Window');
  assert.equal(rivalFatigued.isOwnBrand, false);

  const slowBrand = classifyCreativePlaybook(
    { ...baseCreative, wearout_score: 25, fatigue_status: 'healthy', time_to_brand_sec: 4.8 },
    'bmw'
  );
  assert.equal(slowBrand.badge, 'Tighten Branding & CTA');

  const winner = classifyCreativePlaybook(
    {
      ...baseCreative,
      wearout_score: 20,
      fatigue_status: 'healthy',
      whitespace_theme: true,
      format_fit_score: 91,
    },
    'bmw'
  );
  assert.equal(winner.badge, 'Scale Whitespace Winner');

  const unverified = classifyCreativePlaybook(
    { ...baseCreative, matched_brand_id: 'Unverified / Other', is_verified: false },
    'bmw'
  );
  assert.equal(unverified.badge, 'Brand Match Review Needed');
});

test('buildDecisionBrief compares against top rival when All Brands selected', () => {
  const themesData: PortalThemesResponse = {
    sos_sov: {
      country_iso: 'DE',
      country_name: 'Germany',
      total_spend_usd: 10_000_000,
      total_impressions: 300_000_000,
      audit_coverage_pct: 84,
      brands: [
        {
          brand_id: 'bmw',
          brand_name: 'BMW',
          spend_usd: 3_100_000,
          impressions: 102_000_000,
          sos_pct: 31.0,
          sov_pct: 34.0,
          efficiency_gap_pp: 3.0,
          active_creatives: 24,
        },
        {
          brand_id: 'mercedes',
          brand_name: 'Mercedes-Benz',
          spend_usd: 3_600_000,
          impressions: 96_000_000,
          sos_pct: 36.0,
          sov_pct: 32.0,
          efficiency_gap_pp: -4.0,
          active_creatives: 28,
        },
        {
          brand_id: 'audi',
          brand_name: 'Audi',
          spend_usd: 2_100_000,
          impressions: 66_000_000,
          sos_pct: 21.0,
          sov_pct: 22.0,
          efficiency_gap_pp: 1.0,
          active_creatives: 18,
        },
      ],
    },
    themes_and_fatigue: {
      category_hhi: 2940,
      hhi_concentration: 'Highly Concentrated',
      themes: [
        {
          theme_id: 't1',
          theme_label: 'Bidirectional Home Charging',
          asset_count: 6,
          total_spend_usd: 800_000,
          share_of_spend_pct: 8.0,
          avg_wearout_score: 24,
          brand_counts: { bmw: 0, mercedes: 3, audi: 2, porsche: 1 },
          whitespace_score: 88,
          color: '#0d9488',
        },
      ],
      jaccard_overlaps: [],
      scatter_points: [],
      fatigue_alerts: [
        {
          asset_id: 'BMW-DE-01',
          short_asset_id: 'DE01',
          brand_id: 'bmw',
          brand_name: 'BMW',
          channel: 'YouTube',
          theme_label: 'EV Performance',
          active_weeks: 12,
          peak_weekly_impressions: 2_000_000,
          recent_weekly_impressions: 900_000,
          decay_pct: -55,
          wearout_score: 82,
          weekly_spend_at_risk_usd: 140_000,
          status: 'critical',
        },
      ],
    },
  };

  const breakouts: VelocityBreakoutItem[] = [
    {
      video_id: 'yt1',
      title: 'BMW M Neue Klasse Drift Test',
      channel_name: 'BMW M',
      brand_id: 'bmw',
      sub_brand_label: 'BMW M',
      theme_label: 'Bidirectional Home Charging',
      country: 'Germany',
      views_7d: 1_200_000,
      velocity_multiplier: 4.2,
      breakout_probability: 0.91,
      published_days_ago: 3,
      predicted_breakout: true,
    },
  ];

  const briefAll = buildDecisionBrief(themesData, 'bmw', 'all', breakouts);
  assert.equal(briefAll.length, 3);
  assert.ok(briefAll[0].title.includes('Mercedes-Benz'));
  assert.ok(briefAll[0].headline.includes('Rank #2 of 3'));
  assert.equal(briefAll[1].headline, 'Bidirectional Home Charging');
  assert.equal(briefAll[1].metricValue, '8.0% Market Spend');
  assert.ok(!briefAll[1].detail.includes('YouTube'));
  assert.ok(briefAll[2].headline.includes('$140k/wk'));

  const briefMercedes = buildDecisionBrief(themesData, 'mercedes', 'all', breakouts);
  assert.ok(briefMercedes[0].title.includes('BMW'));
  assert.ok(briefMercedes[0].title.includes('#2 Challenger'));
  assert.ok(briefMercedes[2].detail.includes('Competitor window: BMW'));
});

test('Hill curve math and budget optimizer increase total contribution at constant budget', () => {
  const makeChannel = (
    key: MmmChannelKey,
    label: string,
    alpha: number,
    k: number,
    maxC: number,
    base: number
  ): MmmChannelCurve => ({
    channel_key: key,
    channel_label: label,
    alpha,
    half_saturation_k: k,
    max_contribution: maxC,
    baseline_spend_usd: base,
    min_spend_usd: 150_000,
    max_spend_usd: 2_500_000,
    curve_points: [],
  });

  const channels: Record<MmmChannelKey, MmmChannelCurve> = {
    own_spend_meta_usd: makeChannel(
      'own_spend_meta_usd',
      'Meta Paid Social',
      1.4,
      900_000,
      14_000,
      1_100_000
    ),
    own_spend_youtube_usd: makeChannel(
      'own_spend_youtube_usd',
      'YouTube Video',
      1.5,
      1_150_000,
      18_500,
      950_000
    ),
    own_spend_tiktok_usd: makeChannel(
      'own_spend_tiktok_usd',
      'TikTok Short-Form',
      1.35,
      650_000,
      11_200,
      350_000
    ),
    own_spend_display_usd: makeChannel(
      'own_spend_display_usd',
      'Programmatic Display',
      1.25,
      500_000,
      6_400,
      1_000_000
    ),
  };

  assert.equal(evaluateHillSaturationPct(900_000, 1.4, 900_000), 50);
  assert.equal(evaluateHillResponse(900_000, 1.4, 900_000, 14_000), 7_000);

  const totalBudget = 3_400_000;
  const optimized = optimizeBudgetAllocation(channels, totalBudget);
  const sumOptimized = Object.values(optimized).reduce((a, b) => a + b, 0);
  assert.equal(sumOptimized, totalBudget);

  const sim = computeMmmSimulation(channels, optimized, 'conversions');
  assert.ok(
    sim.expected_outcome_lift_pct > 0,
    `Expected positive lift from optimizer, got ${sim.expected_outcome_lift_pct}%`
  );
  assert.ok(
    optimized.own_spend_display_usd < channels.own_spend_display_usd.baseline_spend_usd
  );
  assert.ok(
    optimized.own_spend_tiktok_usd > channels.own_spend_tiktok_usd.baseline_spend_usd
  );
});

test('formatCurrency places negative sign before dollar sign in compact mode', () => {
  assert.equal(formatCurrency(-90_000, true), '-$90k');
  assert.equal(formatCurrency(-1_250_000, true), '-$1.25M');
  assert.equal(formatCurrency(470_000, true), '$470k');
  assert.equal(formatCompactNumber(5_108_967_419), '5.1B');
  assert.equal(formatCompactNumber(12_400_000), '12.4M');
});

test('aggregateSosSovTrends computes spend/impression weighted monthly and quarterly shares', () => {
  const rows = aggregateSosSovTrends(
    [
      {
        month_start: '2026-01-01',
        brand_id: 'bmw',
        spend_usd: 100,
        impressions: 300,
        sos_pct: 50,
        sov_pct: 60,
      },
      {
        month_start: '2026-01-01',
        brand_id: 'audi',
        spend_usd: 100,
        impressions: 200,
        sos_pct: 50,
        sov_pct: 40,
      },
      {
        month_start: '2026-02-01',
        brand_id: 'bmw',
        spend_usd: 300,
        impressions: 500,
        sos_pct: 75,
        sov_pct: 62.5,
      },
      {
        month_start: '2026-02-01',
        brand_id: 'audi',
        spend_usd: 100,
        impressions: 300,
        sos_pct: 25,
        sov_pct: 37.5,
      },
    ],
    'quarterly'
  );

  assert.equal(rows.length, 1);
  assert.equal(rows[0].period, '2026-Q1');
  // Spend weighted: (100+300) / (200+400) = 400 / 600 = 66.7% (NOT naive average 62.5%)
  assert.equal(rows[0].bmw_sos, 66.7);
  assert.equal(rows[0].audi_sos, 33.3);
  assert.equal(rows[0].bmw_sov, 61.5);
});

test('pairFatigueWithYoutubeSignal, projectMarketShareFromMmm, and resolveMmmScenario work deterministically', () => {
  const signal = pairFatigueWithYoutubeSignal(
    {
      asset_id: 'a1',
      short_asset_id: 'a1',
      brand_id: 'bmw',
      brand_name: 'BMW',
      channel: 'youtube',
      theme_label: 'EV Range & Charging Infrastructure',
      active_weeks: 12,
      peak_weekly_impressions: 1000,
      recent_weekly_impressions: 400,
      decay_pct: -60,
      wearout_score: 60,
      weekly_spend_at_risk_usd: 10000,
      status: 'critical',
    },
    [
      {
        video_id: 'v1',
        title: 'BMW iX3 Charging',
        channel_name: 'BMW',
        brand_id: 'bmw',
        sub_brand_label: 'BMW',
        theme_label: 'EV Range & Charging Infrastructure',
        country: 'EU-Wide',
        views_7d: 500000,
        velocity_multiplier: 3.7,
        breakout_probability: 0.78,
        published_days_ago: 4,
        predicted_breakout: true,
      },
    ],
    'bmw'
  );
  assert.equal(signal.label, 'Refresh Hook (3.7x YT)');
  assert.equal(signal.targetPath, '/creatives?brand_id=bmw&fatigue_status=at_risk');

  const brands = [
    {
      brand_id: 'mercedes' as const,
      brand_name: 'Mercedes-Benz',
      spend_usd: 12_000_000,
      impressions: 1_500_000_000,
      sos_pct: 40.0,
      sov_pct: 40.0,
      efficiency_gap_pp: 0.0,
      active_creatives: 14,
    },
    {
      brand_id: 'bmw' as const,
      brand_name: 'BMW',
      spend_usd: 9_000_000,
      impressions: 1_125_000_000,
      sos_pct: 30.0,
      sov_pct: 30.0,
      efficiency_gap_pp: 0.0,
      active_creatives: 12,
    },
    {
      brand_id: 'audi' as const,
      brand_name: 'Audi',
      spend_usd: 9_000_000,
      impressions: 1_125_000_000,
      sos_pct: 30.0,
      sov_pct: 30.0,
      efficiency_gap_pp: 0.0,
      active_creatives: 11,
    },
  ];

  const baseProj = projectMarketShareFromMmm(60_000, 60_000, brands, 'bmw');
  assert.equal(baseProj?.projectedSosPct, 30.0);
  assert.equal(baseProj?.sosDeltaPp, 0);

  const liftProj = projectMarketShareFromMmm(60_000, 72_000, brands, 'bmw');
  assert.ok(liftProj && liftProj.projectedSosPct > 30.0 && liftProj.projectedSosPct < 100);

  const mmmMock: MmmResponse = {
    brand_id: 'bmw',
    brand_name: 'BMW',
    country: 'Germany',
    panel_type: 'conversions',
    roas_claim_blocked: false,
    roi_label: 'incremental_roas',
    disclaimer: '',
    channels: {
      own_spend_meta_usd: {
        channel_key: 'own_spend_meta_usd',
        channel_label: 'Meta Paid Social',
        alpha: 1.3,
        half_saturation_k: 20_000,
        max_contribution: 250,
        baseline_spend_usd: 20_000,
        min_spend_usd: 0,
        max_spend_usd: 50_000,
        curve_points: [],
      },
      own_spend_youtube_usd: {
        channel_key: 'own_spend_youtube_usd',
        channel_label: 'YouTube Video',
        alpha: 1.3,
        half_saturation_k: 22_000,
        max_contribution: 320,
        baseline_spend_usd: 20_000,
        min_spend_usd: 0,
        max_spend_usd: 50_000,
        curve_points: [],
      },
      own_spend_tiktok_usd: {
        channel_key: 'own_spend_tiktok_usd',
        channel_label: 'TikTok Short-Form',
        alpha: 1.2,
        half_saturation_k: 16_000,
        max_contribution: 240,
        baseline_spend_usd: 10_000,
        min_spend_usd: 0,
        max_spend_usd: 40_000,
        curve_points: [],
      },
      own_spend_display_usd: {
        channel_key: 'own_spend_display_usd',
        channel_label: 'Programmatic Display',
        alpha: 1.1,
        half_saturation_k: 8_000,
        max_contribution: 90,
        baseline_spend_usd: 10_000,
        min_spend_usd: 0,
        max_spend_usd: 30_000,
        curve_points: [],
      },
    },
    theme_attribution: [],
    ladder_comparison: [],
    simulation: {
      baseline_total_spend_usd: 60_000,
      simulated_total_spend_usd: 60_000,
      baseline_total_contribution: 400,
      simulated_total_contribution: 400,
      expected_outcome_lift_pct: 0,
      channels: [
        {
          channel_key: 'own_spend_meta_usd',
          channel_label: 'Meta Paid Social',
          baseline_spend_usd: 20_000,
          proposed_spend_usd: 20_000,
          delta_spend_usd: 0,
          delta_pct: 0,
          saturation_pct: 50,
          marginal_response_per_usd: 4.5,
          roas_mean: 4.0,
          roas_hdi_low: 3.0,
          roas_hdi_high: 5.0,
          baseline_contribution: 125,
          proposed_contribution: 125,
        },
        {
          channel_key: 'own_spend_youtube_usd',
          channel_label: 'YouTube Video',
          baseline_spend_usd: 20_000,
          proposed_spend_usd: 20_000,
          delta_spend_usd: 0,
          delta_pct: 0,
          saturation_pct: 46,
          marginal_response_per_usd: 5.1,
          roas_mean: 4.5,
          roas_hdi_low: 3.4,
          roas_hdi_high: 5.6,
          baseline_contribution: 145,
          proposed_contribution: 145,
        },
        {
          channel_key: 'own_spend_tiktok_usd',
          channel_label: 'TikTok Short-Form',
          baseline_spend_usd: 10_000,
          proposed_spend_usd: 10_000,
          delta_spend_usd: 0,
          delta_pct: 0,
          saturation_pct: 38,
          marginal_response_per_usd: 8.2,
          roas_mean: 5.2,
          roas_hdi_low: 4.0,
          roas_hdi_high: 6.4,
          baseline_contribution: 85,
          proposed_contribution: 85,
        },
        {
          channel_key: 'own_spend_display_usd',
          channel_label: 'Programmatic Display',
          baseline_spend_usd: 10_000,
          proposed_spend_usd: 10_000,
          delta_spend_usd: 0,
          delta_pct: 0,
          saturation_pct: 74,
          marginal_response_per_usd: 1.4,
          roas_mean: 1.9,
          roas_hdi_low: 1.2,
          roas_hdi_high: 2.5,
          baseline_contribution: 45,
          proposed_contribution: 45,
        },
      ],
    },
  };

  const gap = resolveMmmScenario('close_sov_gap', mmmMock, brands, 'bmw');
  assert.equal(gap.optimize, true);
  assert.equal(gap.targetBudgetUsd, 80_000);

  const realloc = resolveMmmScenario('reallocate_fatigue', mmmMock, brands, 'bmw');
  assert.equal(realloc.optimize, false);
  assert.equal(realloc.proposedSpendByChannel?.own_spend_display_usd, 7_500);
  assert.equal(realloc.proposedSpendByChannel?.own_spend_tiktok_usd, 12_500);

  const amp = resolveMmmScenario('amplify_youtube', mmmMock, brands, 'bmw');
  assert.equal(amp.optimize, false);
  assert.equal(amp.proposedSpendByChannel?.own_spend_youtube_usd, 24_000);
  assert.equal(amp.proposedSpendByChannel?.own_spend_tiktok_usd, 12_000);
  assert.equal(amp.targetBudgetUsd, 66_000);
});

test('resolveMmmScenario scales rounding step for small-budget 3-channel scopes', () => {
  const smallChannels = {
    own_spend_meta_usd: {
      channel_key: 'own_spend_meta_usd' as const,
      channel_label: 'Meta Paid Social',
      alpha: 1.3,
      half_saturation_k: 600,
      max_contribution: 120,
      baseline_spend_usd: 600,
      min_spend_usd: 0,
      max_spend_usd: 1500,
      curve_points: [],
    },
    own_spend_youtube_usd: {
      channel_key: 'own_spend_youtube_usd' as const,
      channel_label: 'YouTube Video',
      alpha: 1.4,
      half_saturation_k: 500,
      max_contribution: 140,
      baseline_spend_usd: 400,
      min_spend_usd: 0,
      max_spend_usd: 1200,
      curve_points: [],
    },
    own_spend_tiktok_usd: {
      channel_key: 'own_spend_tiktok_usd' as const,
      channel_label: 'TikTok Short-Form',
      alpha: 1.2,
      half_saturation_k: 400,
      max_contribution: 90,
      baseline_spend_usd: 200,
      min_spend_usd: 0,
      max_spend_usd: 800,
      curve_points: [],
    },
  };
  const smallSim = computeMmmSimulation(
    smallChannels,
    { own_spend_meta_usd: 600, own_spend_youtube_usd: 400, own_spend_tiktok_usd: 200 },
    'conversions'
  );
  smallSim.channels[0].saturation_pct = 78;
  smallSim.channels[0].marginal_response_per_usd = 1.2;
  smallSim.channels[1].saturation_pct = 42;
  smallSim.channels[1].marginal_response_per_usd = 4.8;
  smallSim.channels[2].saturation_pct = 35;
  smallSim.channels[2].marginal_response_per_usd = 2.0;

  const smallMock: MmmResponse = {
    brand_id: 'bmw',
    brand_name: 'BMW',
    country: 'Germany',
    panel_type: 'conversions',
    roas_claim_blocked: false,
    roi_label: 'incremental_roas',
    disclaimer: '',
    champion_tier: 'tier3_bayesian_pymc_nutpie',
    active_channels: ['own_spend_meta_usd', 'own_spend_youtube_usd', 'own_spend_tiktok_usd'],
    channels: smallChannels as unknown as MmmResponse['channels'],
    theme_attribution: [],
    ladder_comparison: [],
    simulation: smallSim,
  };

  const realloc = resolveMmmScenario('reallocate_fatigue', smallMock, [], 'bmw');
  assert.equal(realloc.targetBudgetUsd, 1200);
  assert.ok((realloc.proposedSpendByChannel?.own_spend_meta_usd ?? 600) < 600);
  assert.ok((realloc.proposedSpendByChannel?.own_spend_youtube_usd ?? 400) > 400);

  const amp = resolveMmmScenario('amplify_youtube', smallMock, [], 'bmw');
  assert.ok((amp.proposedSpendByChannel?.own_spend_youtube_usd ?? 400) > 400);
  assert.ok((amp.proposedSpendByChannel?.own_spend_tiktok_usd ?? 200) > 200);
});
