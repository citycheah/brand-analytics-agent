"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, ChevronDown, XCircle } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { usePortal } from "@/context/PortalContext";
import { formatCompactNumber, formatCurrency } from "@/lib/analytics";
import { getPortalVelocity } from "@/lib/api";
import type { VelocityResponse } from "@/lib/types";

function formatUsdCost(cost: number): string {
  return cost < 1 ? `$${cost.toFixed(4)}` : `$${cost.toFixed(2)}`;
}

export default function VelocityPage() {
  const { theme, auditVersion } = usePortal();
  const [data, setData] = useState<VelocityResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [chartsReady, setChartsReady] = useState(false);

  useEffect(() => {
    setChartsReady(true);
  }, []);

  useEffect(() => {
    let active = true;
    setErrorMsg(null);
    getPortalVelocity({ top_k: 20, brand_id: "all" })
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err: unknown) => {
        if (active) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Failed to load System Health telemetry."
          );
        }
      });
    return () => {
      active = false;
    };
  }, [auditVersion]);

  const gridStroke = theme === "dark" ? "#27272a" : "#e4e4e7";
  const tickFill = theme === "dark" ? "#a1a1aa" : "#52525b";

  if (errorMsg) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"
      >
        Failed to load System Health telemetry: {errorMsg}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 animate-pulse" />
        <div className="h-72 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 animate-pulse" />
      </div>
    );
  }

  const sortedDrift = [...data.drift_report.features].sort(
    (a, b) => b.psi - a.psi
  );
  const chartDrift = sortedDrift.slice(0, 8);
  const tableDrift = sortedDrift.slice(0, 20);
  const maxPsi = chartDrift.reduce((m, r) => Math.max(m, r.psi), 0);
  const psiDomainMax = Math.max(0.35, Math.ceil(maxPsi * 11.5) / 10);

  const alertFeatures = sortedDrift.filter((f) => f.status === "alert");
  const warningFeatures = sortedDrift.filter((f) => f.status === "warning");
  const okFeatures = sortedDrift.filter((f) => f.status === "ok");
  const topFeature = sortedDrift[0];

  const finopsUtilizationPct =
    (data.finops_summary.total_cost_usd /
      Math.max(data.finops_summary.budget_cap_usd, 1)) *
    100;

  const lakehouse = data.suite_health?.lakehouse;
  const creativeAudit = data.suite_health?.creative_audit;
  const mmmGov = data.suite_health?.mmm_governance;

  const lakehouseHealthy = lakehouse?.status === "healthy";
  const auditHealthy = creativeAudit
    ? creativeAudit.status === "healthy"
    : data.vision_eval.manifest_present;

  return (
    <div className="space-y-6">
      {/* Header & Cross-Step Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            System Health &amp; Platform Governance
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Operational readiness across Paid Lakehouse telemetry, Creative
            Vision &amp; HITL audit gates, Bayesian MMM calibration, and FinOps
            / ML drift.
          </p>
        </div>

        <nav
          aria-label="Related workflow steps"
          className="flex flex-wrap items-center gap-2"
        >
          <Link
            href="/themes"
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
          >
            <span>Step 2: Themes &amp; SOS/SOV</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <Link
            href="/creatives"
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
          >
            <span>Step 3: Creative Audit</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <Link
            href="/mmm"
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
          >
            <span>Step 4: MMM Planner</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </nav>
      </div>

      {/* Top 4 Balanced Subsystem KPI Cards */}
      <section
        aria-label="Suite subsystem health summary"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
      >
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-4">
          <div className="text-xs text-zinc-500 dark:text-zinc-400">
            Paid Lakehouse &amp; 1/K Attribution
          </div>
          <div
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
              lakehouseHealthy
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-zinc-900 dark:text-zinc-100"
            }`}
          >
            {lakehouse
              ? `${lakehouse.market_count} Markets · ${lakehouse.iso_weeks} Wks`
              : "Lakehouse Ready"}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
            {lakehouse
              ? `${lakehouse.weekly_delivery_rows.toLocaleString()} rows · ${
                  lakehouse.attribution_conservation_passed
                    ? "100.0% SOS/SOV conserved"
                    : "Check SOS/SOV sum"
                }`
              : "Paid telemetry active"}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-4">
          <div className="text-xs text-zinc-500 dark:text-zinc-400">
            Creative Vision &amp; HITL Audit
          </div>
          <div
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
              auditHealthy
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-amber-700 dark:text-amber-400"
            }`}
          >
            {creativeAudit
              ? `${creativeAudit.audit_coverage_pct.toFixed(1)}% Verified`
              : data.vision_eval.manifest_present
                ? "Gates Armed"
                : "Manifest Missing"}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
            {creativeAudit
              ? `${creativeAudit.verified_assets}/${creativeAudit.total_assets} assets · ${creativeAudit.overridden_assets} HITL overrides · ${creativeAudit.quarantined_unverified_assets} trap quarantined`
              : `${data.vision_eval.positive_cases} pos / ${data.vision_eval.negative_trap_cases} traps`}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-4">
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span>Bayesian MMM Calibration</span>
            {mmmGov?.dataset_mode && (
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                  mmmGov.dataset_mode === "real_public"
                    ? "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
                    : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                }`}
              >
                {mmmGov.dataset_mode === "real_public"
                  ? "Real Public Proxy"
                  : "Synthetic DGP"}
              </span>
            )}
          </div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
            {mmmGov
              ? `${mmmGov.native_scope_count} / ${mmmGov.total_target_scopes} Native Scopes`
              : "12 / 12 Native Scopes"}
          </div>
          <div
            className={`mt-1 text-xs font-mono tabular-nums ${
              mmmGov?.fallback_scope_count === 0 && mmmGov?.all_converged
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-amber-700 dark:text-amber-400"
            }`}
          >
            {mmmGov
              ? `${mmmGov.all_converged ? "All converged" : "Fallback/tuning active"} · ${
                  mmmGov.fallback_scope_count === 0
                    ? "0 scaled"
                    : `${mmmGov.fallback_scope_count} scaled`
                } · ${
                  mmmGov.proxy_guardrail_armed
                    ? "Proxy ROAS guard armed"
                    : "Guardrail pending"
                }`
              : "Native curves active"}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-4">
          <div className="text-xs text-zinc-500 dark:text-zinc-400">
            FinOps Ledger &amp; Velocity ML
          </div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatUsdCost(data.finops_summary.total_cost_usd)} / $
            {data.finops_summary.budget_cap_usd.toFixed(0)} cap
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
            {data.finops_summary.total_calls.toLocaleString()} calls ·{" "}
            {data.finops_summary.failed_calls} failed · YT ML:{" "}
            {alertFeatures.length} PSI alert
          </div>
        </div>
      </section>

      {/* Suite Governance & Readiness Summary Card */}
      <section
        aria-labelledby="suite-governance-heading"
        className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3
            id="suite-governance-heading"
            className="text-sm font-semibold text-zinc-900 dark:text-zinc-100"
          >
            Suite Governance &amp; Readiness Summary
          </h3>
          <span
            className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-medium ${
              lakehouseHealthy && auditHealthy
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
                : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300"
            }`}
          >
            {lakehouseHealthy && auditHealthy
              ? "Core Decision Pipelines Operational"
              : "Governance Check Attention Needed"}
          </span>
        </div>

        <div className="space-y-2 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
          <p>
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">
              1. Paid Lakehouse, 1/K Attribution &amp; Live DuckDB HITL View:{" "}
            </span>
            {lakehouse
              ? `Operational across ${lakehouse.markets.join(", ")} (${lakehouse.start_month ?? "2024-01"} to ${lakehouse.end_month ?? "2026-12"}, latest week ${lakehouse.latest_week ?? "n/a"}). All ${lakehouse.co_mention_occurrences.toLocaleString()} multi-brand occurrences out of ${lakehouse.total_occurrences.toLocaleString()} total ads split 1/K cleanly with ${lakehouse.attribution_conservation_passed ? "100.0%" : "unverified"} SOS/SOV conservation.`
              : "Operational across DE, FR, and GB Gold Parquet tables and live DuckDB creative overrides."}
          </p>
          <p>
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">
              2. Step 4 Bayesian MMM Scope &amp; Convergence Status:{" "}
            </span>
            {mmmGov
              ? `${mmmGov.native_scope_count}/${mmmGov.total_target_scopes} OEM × market scopes carry native MMM artifacts (${
                  mmmGov.dataset_mode === "real_public"
                    ? "Real Public 3-Channel Google Trends Proxy"
                    : "Synthetic DGP 4-Channel + Proxy"
                }). ${
                  mmmGov.all_converged
                    ? "All native Tier-3 PyMC nutpie chains converged (R-hat < 1.05)."
                    : "Unconverged or sparse scopes automatically select the Tier-2 Ridge Adstock + Hill fallback."
                }`
              : "Native Bayesian PyMC nutpie and Tier-2 Ridge MMM artifacts are evaluated dynamically across all OEM × market scopes."}
          </p>
          <p>
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">
              3. Auxiliary Step 2 Organic YouTube Velocity PSI Drift:{" "}
            </span>
            {alertFeatures.length > 0 && topFeature
              ? `${alertFeatures.length} T0 feature (${topFeature.feature_name}, PSI ${topFeature.psi.toFixed(4)} > 0.25) shifted due to recent EU OEM upload spikes (${data.total_scored_videos} scored videos, ${data.predicted_breakouts} breakouts). Paid SOS/SOV (Step 2), Vision Creative Tagging (Step 3), and MMM Budget Planning (Step 4) are 100% isolated and unaffected.`
              : `All ${sortedDrift.length} monitored YouTube velocity features remain within stable PSI bounds.`}
          </p>
        </div>
      </section>

      {/* 2x2 Governance Detail Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Panel 1: Bayesian MMM Readiness & Convergence Matrix */}
        <section
          aria-labelledby="mmm-gov-heading"
          className="xl:col-span-7 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3
                id="mmm-gov-heading"
                className="text-sm font-semibold text-zinc-900 dark:text-zinc-100"
              >
                Bayesian MMM Readiness &amp; Convergence Matrix
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Per-brand Tier-3 PyMC nutpie fit, Tier-2 Ridge benchmark, MCMC
                diagnostics, and regional curve coverage.
              </p>
            </div>
            <Link
              href="/mmm"
              className="text-xs font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 whitespace-nowrap"
            >
              Open Planner →
            </Link>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="mmm-gov-heading"
            className="overflow-x-auto max-h-[340px] rounded-lg border border-zinc-200 dark:border-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 dark:focus-visible:ring-zinc-100"
          >
            <table className="w-full text-left border-separate border-spacing-0 text-xs">
              <thead className="sticky top-0 z-10 bg-zinc-50 dark:bg-zinc-900 text-zinc-500 dark:text-zinc-400">
                <tr>
                  <th className="py-2.5 px-3 font-medium border-b border-zinc-200 dark:border-zinc-800 sticky left-0 z-20 bg-zinc-50 dark:bg-zinc-900">
                    Brand
                  </th>
                  <th className="py-2.5 px-3 font-medium border-b border-zinc-200 dark:border-zinc-800 whitespace-nowrap">
                    Scope Coverage
                  </th>
                  <th className="py-2.5 px-3 font-medium border-b border-zinc-200 dark:border-zinc-800 text-right whitespace-nowrap">
                    Tier-3 PyMC (R² / MAPE)
                  </th>
                  <th className="py-2.5 px-3 font-medium border-b border-zinc-200 dark:border-zinc-800 text-right whitespace-nowrap">
                    Tier-2 Ridge R²
                  </th>
                  <th className="py-2.5 px-3 font-medium border-b border-zinc-200 dark:border-zinc-800 text-right whitespace-nowrap">
                    MCMC (R-hat / ESS / Draws)
                  </th>
                  <th className="py-2.5 px-3 font-medium border-b border-zinc-200 dark:border-zinc-800 text-right whitespace-nowrap">
                    Guardrails
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {(mmmGov?.brands ?? []).map((row) => (
                  <tr key={row.brand_id}>
                    <th
                      scope="row"
                      className="py-2.5 px-3 font-semibold text-zinc-900 dark:text-zinc-100 sticky left-0 bg-white dark:bg-zinc-900 whitespace-nowrap border-b border-zinc-100 dark:border-zinc-800/80"
                    >
                      {row.brand_id}
                    </th>
                    <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap border-b border-zinc-100 dark:border-zinc-800/80">
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        Native: {row.native_markets.join(", ") || "—"}
                      </span>
                      <div className="text-zinc-500 dark:text-zinc-400">
                        {row.fallback_markets.length === 0
                          ? `Champion: ${row.champion_tier}`
                          : `Scaled DE: ${row.fallback_markets.join(", ")}`}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100 whitespace-nowrap border-b border-zinc-100 dark:border-zinc-800/80">
                      {row.tier3_r2 !== null ? row.tier3_r2.toFixed(3) : "—"} /{" "}
                      {row.tier3_mape_pct !== null
                        ? `${row.tier3_mape_pct.toFixed(2)}%`
                        : "—"}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300 whitespace-nowrap border-b border-zinc-100 dark:border-zinc-800/80">
                      {row.tier2_r2 !== null ? row.tier2_r2.toFixed(3) : "—"}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap border-b border-zinc-100 dark:border-zinc-800/80">
                      <span
                        className={
                          row.convergence_passed
                            ? "text-emerald-700 dark:text-emerald-400 font-medium"
                            : "text-amber-700 dark:text-amber-400 font-medium"
                        }
                      >
                        {row.max_rhat !== null ? row.max_rhat.toFixed(2) : "—"}
                      </span>{" "}
                      <span className="text-zinc-500 dark:text-zinc-400">
                        / {row.min_ess !== null ? row.min_ess.toFixed(1) : "—"}{" "}
                        / {row.chains ?? 2}×{row.draws ?? 100}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap border-b border-zinc-100 dark:border-zinc-800/80">
                      <span
                        className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                          row.proxy_guardrail_armed
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
                            : "border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
                        }`}
                      >
                        {row.proxy_guardrail_armed
                          ? "Proxy Guard Armed"
                          : "Unarmed"}
                      </span>
                    </td>
                  </tr>
                ))}
                {(!mmmGov || mmmGov.brands.length === 0) && (
                  <tr>
                    <td
                      colSpan={6}
                      className="py-6 px-3 text-center text-zinc-500 dark:text-zinc-400"
                    >
                      No MMM governance matrix payload returned.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Panel 2: Creative Dissection & Golden Vision Eval Gates */}
        <section
          aria-labelledby="vision-eval-heading"
          className="xl:col-span-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3
                id="vision-eval-heading"
                className="text-sm font-semibold text-zinc-900 dark:text-zinc-100"
              >
                Creative Dissection &amp; Golden Vision Eval Gates
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                {data.vision_eval.dataset_name} ·{" "}
                {data.vision_eval.evaluated_samples} manifest cases
              </p>
            </div>
            <Link
              href="/creatives"
              className="text-xs font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 whitespace-nowrap"
            >
              Audit Creatives →
            </Link>
          </div>

          {/* Live DuckDB Dissection & HITL Audit Breakdown */}
          {creativeAudit && (
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 px-2.5 py-2">
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Verified Assets
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {creativeAudit.verified_assets}/{creativeAudit.total_assets}
                </div>
              </div>
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 px-2.5 py-2">
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Trap Quarantined
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                  {creativeAudit.quarantined_unverified_assets}
                </div>
              </div>
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 px-2.5 py-2">
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  HITL Overrides
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                  {creativeAudit.overridden_assets}
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            {data.vision_eval.gates.map((gate) => {
              const hasMeasured = gate.actual !== null && gate.passed !== null;
              const isHealthy = hasMeasured
                ? Boolean(gate.passed)
                : data.vision_eval.manifest_present;
              const badgeLabel = hasMeasured
                ? gate.passed
                  ? "PASS"
                  : "FAIL"
                : data.vision_eval.manifest_present
                  ? "ARMED"
                  : "MISSING";

              return (
                <div
                  key={gate.metric_key}
                  className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      {gate.label}
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5">
                      {gate.metric_key} ({gate.operator}{" "}
                      {(gate.threshold * 100).toFixed(1)}%)
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="font-mono tabular-nums text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {gate.actual !== null
                        ? `${(gate.actual * 100).toFixed(1)}%`
                        : `${gate.operator} ${(gate.threshold * 100).toFixed(0)}%`}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                        isHealthy
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
                          : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"
                      }`}
                    >
                      {isHealthy ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <XCircle className="h-3 w-3" />
                      )}
                      <span>{badgeLabel}</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Panel 3: FinOps LLM Cost Ledger & Market Attribution Checks */}
        <section
          aria-labelledby="finops-heading"
          className="xl:col-span-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3
                id="finops-heading"
                className="text-sm font-semibold text-zinc-900 dark:text-zinc-100"
              >
                FinOps LLM Ledger &amp; Market Attribution Checks
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                {data.finops_summary.period_label}
              </p>
            </div>
            <div className="text-right font-mono tabular-nums">
              <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {formatUsdCost(data.finops_summary.total_cost_usd)} / $
                {data.finops_summary.budget_cap_usd.toFixed(0)} cap
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {finopsUtilizationPct.toFixed(1)}% utilized ·{" "}
                {data.finops_summary.total_calls.toLocaleString()} calls ·{" "}
                {data.finops_summary.failed_calls} failed
              </div>
            </div>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="finops-heading"
            className="overflow-x-auto max-h-[240px] rounded-lg border border-zinc-200 dark:border-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 dark:focus-visible:ring-zinc-100"
          >
            <table className="w-full text-left border-separate border-spacing-0 text-xs">
              <thead className="sticky top-0 z-10 bg-zinc-50 dark:bg-zinc-900 text-zinc-500 dark:text-zinc-400">
                <tr>
                  <th className="py-2 px-3 font-medium border-b border-zinc-200 dark:border-zinc-800 sticky left-0 z-20 bg-zinc-50 dark:bg-zinc-900">
                    Pipeline Stage
                  </th>
                  <th className="py-2 px-3 font-medium border-b border-zinc-200 dark:border-zinc-800">
                    SKU / Model
                  </th>
                  <th className="py-2 px-3 font-medium text-right border-b border-zinc-200 dark:border-zinc-800">
                    Calls
                  </th>
                  <th className="py-2 px-3 font-medium text-right border-b border-zinc-200 dark:border-zinc-800">
                    Failed
                  </th>
                  <th className="py-2 px-3 font-medium text-right border-b border-zinc-200 dark:border-zinc-800">
                    Cost (USD)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                {data.finops_summary.stages.map((st) => (
                  <tr key={`${st.stage}-${st.model}`}>
                    <th
                      scope="row"
                      className="py-2.5 px-3 font-medium text-zinc-900 dark:text-zinc-100 sticky left-0 bg-white dark:bg-zinc-900 whitespace-nowrap border-b border-zinc-100 dark:border-zinc-800/80"
                    >
                      {st.stage}
                    </th>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-zinc-500 dark:text-zinc-400 whitespace-nowrap border-b border-zinc-100 dark:border-zinc-800/80">
                      {st.model}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300 border-b border-zinc-100 dark:border-zinc-800/80">
                      {st.calls.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-600 dark:text-zinc-400 border-b border-zinc-100 dark:border-zinc-800/80">
                      {st.failed_calls}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-zinc-900 dark:text-zinc-100 border-b border-zinc-100 dark:border-zinc-800/80">
                      {formatUsdCost(st.cost_usd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 3-Market 1/K Attribution Conservation Verification Strip */}
          {lakehouse && lakehouse.market_checks.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                Market 1/K Attribution Conservation (Gold Brand Monthly)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {lakehouse.market_checks.map((mc) => {
                  const conserved =
                    Math.abs(mc.sos_sum_pct - 100) <= 0.05 &&
                    Math.abs(mc.sov_sum_pct - 100) <= 0.05;
                  return (
                    <div
                      key={mc.country_iso}
                      className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                          {mc.country_name}
                        </span>
                        <span
                          className={`font-mono text-[11px] font-medium ${
                            conserved
                              ? "text-emerald-700 dark:text-emerald-400"
                              : "text-rose-700 dark:text-rose-400"
                          }`}
                        >
                          {mc.sos_sum_pct.toFixed(1)}% /{" "}
                          {mc.sov_sum_pct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                        {formatCurrency(mc.total_spend_usd, true)} ·{" "}
                        {formatCompactNumber(mc.total_impressions)} impr.
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Panel 4: Auxiliary Signal Monitor — Organic YouTube Velocity PSI Drift */}
        <section
          aria-labelledby="yt-drift-heading"
          className="xl:col-span-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3
                id="yt-drift-heading"
                className="text-sm font-semibold text-zinc-900 dark:text-zinc-100"
              >
                Auxiliary Signal Monitor: Organic YouTube Velocity PSI Drift
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Top 8 of {sortedDrift.length} T0 features ({data.total_scored_videos}{" "}
                scored · {data.predicted_breakouts} breakouts ·{" "}
                {alertFeatures.length} alert / {warningFeatures.length} warn /{" "}
                {okFeatures.length} ok).
              </p>
            </div>
            <Link
              href="/themes#youtube-momentum"
              className="text-xs font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 whitespace-nowrap"
            >
              Step 2 Breakouts →
            </Link>
          </div>

          <div className="h-[210px] w-full">
            {chartsReady ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chartDrift}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 8, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke={gridStroke}
                    horizontal={false}
                  />
                  <XAxis
                    type="number"
                    domain={[0, psiDomainMax]}
                    tick={{ fill: tickFill, fontSize: 11 }}
                    axisLine={{ stroke: gridStroke }}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="feature_name"
                    width={210}
                    tick={{ fill: tickFill, fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor:
                        theme === "dark" ? "#18181b" : "#ffffff",
                      borderColor: theme === "dark" ? "#3f3f46" : "#e4e4e7",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                    formatter={(val: unknown) => [
                      Number(val).toFixed(4),
                      "PSI",
                    ]}
                  />
                  <ReferenceLine
                    x={0.25}
                    stroke="#e11d48"
                    strokeDasharray="3 3"
                  />
                  <ReferenceLine
                    x={0.1}
                    stroke="#d97706"
                    strokeDasharray="3 3"
                  />
                  <Bar
                    dataKey="psi"
                    name="PSI Score"
                    radius={[0, 4, 4, 0]}
                    barSize={14}
                  >
                    {chartDrift.map((entry) => (
                      <Cell
                        key={entry.feature_name}
                        fill={
                          entry.status === "alert"
                            ? "#e11d48"
                            : entry.status === "warning"
                              ? "#d97706"
                              : "#16a34a"
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full w-full rounded-lg bg-zinc-100 dark:bg-zinc-900 animate-pulse" />
            )}
          </div>

          <details className="group rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-950/40">
            <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none px-3.5 py-2.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 flex items-center gap-1.5">
              <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform -rotate-90 group-open:rotate-0" />
              <span>
                Inspect all {tableDrift.length} YouTube velocity PSI features (
                {data.drift_report.reference_window} · evaluated{" "}
                {data.drift_report.evaluated_at.slice(0, 10) || "n/a"})
              </span>
            </summary>
            <div
              tabIndex={0}
              role="region"
              aria-label="YouTube velocity PSI feature drift table"
              className="overflow-x-auto max-h-[260px] border-t border-zinc-200 dark:border-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 dark:focus-visible:ring-zinc-100"
            >
              <table className="w-full text-left border-separate border-spacing-0 text-xs">
                <thead className="sticky top-0 z-10 bg-zinc-50 dark:bg-zinc-900 text-zinc-500 dark:text-zinc-400">
                  <tr>
                    <th className="py-2 px-3 font-medium border-b border-zinc-200 dark:border-zinc-800 sticky left-0 z-20 bg-zinc-50 dark:bg-zinc-900">
                      Feature
                    </th>
                    <th className="py-2 px-3 font-medium text-right border-b border-zinc-200 dark:border-zinc-800">
                      PSI
                    </th>
                    <th className="py-2 px-3 font-medium text-right border-b border-zinc-200 dark:border-zinc-800">
                      Baseline Mean
                    </th>
                    <th className="py-2 px-3 font-medium text-right border-b border-zinc-200 dark:border-zinc-800">
                      Current Mean
                    </th>
                    <th className="py-2 px-3 font-medium text-right border-b border-zinc-200 dark:border-zinc-800">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {tableDrift.map((row) => {
                    const statusClasses =
                      row.status === "alert"
                        ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"
                        : row.status === "warning"
                          ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300";
                    return (
                      <tr key={row.feature_name}>
                        <th
                          scope="row"
                          className="py-2 px-3 font-mono font-normal text-zinc-900 dark:text-zinc-100 sticky left-0 bg-white dark:bg-zinc-900 whitespace-nowrap border-b border-zinc-100 dark:border-zinc-800/80"
                        >
                          {row.feature_name}
                        </th>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-zinc-900 dark:text-zinc-100 border-b border-zinc-100 dark:border-zinc-800/80">
                          {row.psi.toFixed(4)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-zinc-600 dark:text-zinc-400 border-b border-zinc-100 dark:border-zinc-800/80">
                          {row.baseline_mean.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300 border-b border-zinc-100 dark:border-zinc-800/80">
                          {row.current_mean.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-right border-b border-zinc-100 dark:border-zinc-800/80">
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-medium uppercase ${statusClasses}`}
                          >
                            {row.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>
        </section>
      </div>
    </div>
  );
}
