# Copyright 2026 Google LLC
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     https://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
"""Federated lakehouse ADK tools and Portal service helpers powered by `intel-core`."""

from __future__ import annotations

import calendar
import json
import math
import re
import time
from io import BytesIO
from pathlib import Path
from typing import Any

import duckdb
import pandas as pd
from intel_core.evals import DEFAULT_GOLDEN_MANIFEST_PATH, load_golden_manifest
from intel_core.gemini import summarize_ledger
from intel_core.optimize import simulate_budget_reallocation
from intel_core.schemas import (
    OverrideFieldName,
    OverrideTargetType,
    canonicalize_brand_id,
    country_display_name,
    normalize_country_iso,
)
from intel_core.storage import (
    HumanOverrideStore,
    read_parquet_table,
    register_live_dissection_view,
)
from PIL import Image, ImageDraw

from brand_analytics_app import configs
from brand_analytics_app.tools.cache import REPORT_CACHE


def get_lakehouse_root() -> Path:
    """Returns the configured local Hive/Parquet lakehouse root directory."""
    return Path(configs.INTEL_LAKEHOUSE_DIR).resolve()


def get_velocity_gold_dir() -> Path:
    """Returns the configured Gold velocity output directory."""
    return Path(configs.VELOCITY_GOLD_DIR).resolve()


def _resolve_dissection_path(lakehouse: Path) -> Path:
    silver_path = lakehouse / "silver" / "dim_creative_dissection"
    if silver_path.exists():
        return silver_path
    return lakehouse / "bronze" / "seed_creative_dissection"


def _resolve_themes_path(lakehouse: Path) -> Path:
    for candidate in (
        lakehouse / "gold" / "dim_creative_themes",
        lakehouse / "silver" / "dim_creative_themes",
        lakehouse / "bronze" / "seed_creative_themes",
    ):
        if candidate.exists():
            return candidate
    return lakehouse / "bronze" / "seed_creative_themes"


def _clean_records(df: pd.DataFrame) -> list[dict[str, Any]]:
    """Converts a DataFrame into JSON-safe Python dicts with ISO dates and no NaNs."""
    if df.empty:
        return []
    records = df.to_dict(orient="records")
    cleaned: list[dict[str, Any]] = []
    for row in records:
        out: dict[str, Any] = {}
        for k, v in row.items():
            if hasattr(v, "tolist") and not isinstance(v, str | bytes):
                v = v.tolist()
            if isinstance(v, list):
                out[k] = [str(item) for item in v]
            elif pd.isna(v) if not isinstance(v, list | dict) else False:
                out[k] = None
            elif hasattr(v, "isoformat"):
                out[k] = v.isoformat()
            elif hasattr(v, "item"):
                out[k] = v.item()
            else:
                out[k] = v
        cleaned.append(out)
    return cleaned


def _finite_float(val: Any) -> float | None:
    """Returns a finite Python float or None for missing / NaN / infinite scalars."""
    if val is None or pd.isna(val):
        return None
    num = float(val)
    return num if math.isfinite(num) else None


def _safe_bool(val: Any) -> bool:
    """Converts scalar values cleanly while treating None / NaN / pd.NA as False."""
    if val is None or pd.isna(val):
        return False
    return bool(val)


def _safe_country_iso(country: str | None) -> str:
    raw = (country or "DE").strip()
    if len(raw) == 2 and raw.isalpha():
        return normalize_country_iso(raw)
    return normalize_country_iso(raw)


def _month_bounds_to_dates(
    start_month: str | None,
    end_month: str | None,
) -> tuple[str | None, str | None]:
    """Expands `YYYY-MM` month bounds to inclusive `YYYY-MM-DD` dates while keeping full dates intact."""
    start_clean = start_month.strip() if start_month and start_month.strip() else None
    end_clean = end_month.strip() if end_month and end_month.strip() else None

    start_date: str | None = None
    if start_clean:
        m_full = re.match(r"^(\d{4}-\d{2}-\d{2})", start_clean)
        m_ym = re.match(r"^(\d{4}-\d{2})", start_clean)
        if m_full:
            start_date = m_full.group(1)
        elif m_ym:
            start_date = f"{m_ym.group(1)}-01"

    end_date: str | None = None
    if end_clean:
        m_full = re.match(r"^(\d{4}-\d{2}-\d{2})", end_clean)
        m_ym = re.match(r"^(\d{4}-\d{2})", end_clean)
        if m_full:
            end_date = m_full.group(1)
        elif m_ym:
            ym = m_ym.group(1)
            year_num, month_num = int(ym[:4]), int(ym[5:7])
            if 1 <= month_num <= 12:
                last_day = calendar.monthrange(year_num, month_num)[1]
                end_date = f"{year_num:04d}-{month_num:02d}-{last_day:02d}"
            else:
                end_date = f"{ym}-28"

    return start_date, end_date


def _compute_brand_asset_audit_counts(
    lakehouse: Path,
    canon_brand: str,
) -> dict[str, int]:
    """Computes brand-specific asset verification counts including comma-separated co-mentions."""
    con = duckdb.connect(":memory:")
    try:
        themes_path = _resolve_themes_path(lakehouse)
        view_name = register_live_dissection_view(
            con,
            assets_path=lakehouse / "silver" / "dim_creative_asset",
            dissection_path=_resolve_dissection_path(lakehouse),
            overrides_dir=lakehouse / "overrides",
            themes_path=themes_path if themes_path.exists() else None,
        )
        row = con.execute(
            f"""
            SELECT
                COUNT(DISTINCT asset_id) AS total_assets,
                COUNT(DISTINCT CASE WHEN belongs_to_brand = TRUE THEN asset_id END) AS verified_assets
            FROM {view_name}
            WHERE list_contains(
                string_split(
                    COALESCE(NULLIF(matched_brand_id, ''), NULLIF(evaluated_brand_id, ''), brand_id_raw),
                    ','
                ),
                ?
            )
            """,
            [canon_brand],
        ).fetchone()
    finally:
        con.close()
    total = int(row[0] or 0) if row else 0
    verified = int(row[1] or 0) if row else 0
    return {"total_assets": total, "verified_assets": verified}


def _compute_audit_coverage_by_brand(lakehouse: Path) -> dict[str, dict[str, Any]]:
    con = duckdb.connect(":memory:")
    try:
        themes_path = _resolve_themes_path(lakehouse)
        view_name = register_live_dissection_view(
            con,
            assets_path=lakehouse / "silver" / "dim_creative_asset",
            dissection_path=_resolve_dissection_path(lakehouse),
            overrides_dir=lakehouse / "overrides",
            themes_path=themes_path if themes_path.exists() else None,
        )
        rows = con.execute(
            f"""
            SELECT
                COALESCE(NULLIF(matched_brand_id, ''), NULLIF(evaluated_brand_id, ''), brand_id_raw) AS brand_id,
                COUNT(DISTINCT asset_id) AS total_assets,
                COUNT(DISTINCT CASE WHEN belongs_to_brand = TRUE THEN asset_id END) AS verified_assets,
                COUNT(DISTINCT CASE WHEN has_human_override = TRUE THEN asset_id END) AS overridden_assets
            FROM {view_name}
            GROUP BY 1
            """
        ).fetchdf()
    finally:
        con.close()

    result: dict[str, dict[str, Any]] = {}
    for _, row in rows.iterrows():
        brand = str(row["brand_id"] or "")
        total = max(1, int(row["total_assets"] or 0))
        verified = int(row["verified_assets"] or 0)
        overridden = int(row["overridden_assets"] or 0)
        result[brand] = {
            "total_assets": int(row["total_assets"] or 0),
            "verified_assets": verified,
            "overridden_assets": overridden,
            "audit_coverage_pct": round(100.0 * verified / total, 2),
        }
    return result


def query_federated_sos_sov(
    brand_ids: list[str] | None = None,
    country: str = "Germany",
    start_month: str | None = None,
    end_month: str | None = None,
) -> dict[str, Any]:
    """Queries Gold SOS/SOV performance and live DuckDB audit coverage from the federated lakehouse.

    Args:
        brand_ids: Optional list of brand names to filter (e.g. ["BMW", "Mercedes-Benz"]).
        country: Target country name or ISO code (default: "Germany").
        start_month: Optional inclusive ISO date/month start filter (e.g. "2025-01" or "2025-01-01").
        end_month: Optional inclusive ISO date/month end filter (e.g. "2026-12" or "2026-12-31").

    Returns:
        Dict with brand totals, monthly trend series, `date_window`, `co_mention_summary`,
        `audit_coverage_pct`, and modeled-spend disclosures.
    """
    lakehouse = get_lakehouse_root()
    country_iso = _safe_country_iso(country)
    start_date, end_date = _month_bounds_to_dates(start_month, end_month)
    empty_co_mention = {
        "co_mention_occurrences": 0,
        "total_occurrences": 0,
        "co_mention_spend_usd": 0.0,
        "co_mention_share_pct": 0.0,
        "attribution_rule": "1/K equal split",
    }
    gold_df = read_parquet_table(lakehouse / "gold" / "gold_brand_monthly", table_name="gold_brand_monthly")
    if gold_df.empty:
        return {
            "status": "empty",
            "country_iso": country_iso,
            "country_name": country_display_name(country_iso),
            "total_spend_usd": 0.0,
            "total_impressions": 0,
            "brands": [],
            "monthly_series": [],
            "audit_coverage_pct": 0.0,
            "date_window": {
                "start_month": start_date[:7] if start_date else None,
                "end_month": end_date[:7] if end_date else None,
                "month_count": 0,
            },
            "co_mention_summary": empty_co_mention,
        }

    canon_brands = (
        {canonicalize_brand_id(b) or b.strip() for b in brand_ids if b and b.strip()}
        if brand_ids
        else None
    )
    con = duckdb.connect(":memory:")
    try:
        con.register("gold_brand_monthly_tbl", gold_df)
        clauses = ["country_iso = ?"]
        params: list[Any] = [country_iso]
        if start_date:
            clauses.append("CAST(month_start AS VARCHAR) >= ?")
            params.append(start_date)
        if end_date:
            clauses.append("CAST(month_start AS VARCHAR) <= ?")
            params.append(end_date)
        if canon_brands:
            placeholders = ", ".join(["?"] * len(canon_brands))
            clauses.append(f"brand_id IN ({placeholders})")
            params.extend(sorted(canon_brands))
        where_sql = " AND ".join(clauses)

        monthly_df = con.execute(
            f"""
            SELECT
                CAST(month_start AS VARCHAR) AS month_start,
                country_iso,
                brand_id,
                spend_usd,
                impressions,
                sos_pct,
                sov_pct,
                audit_coverage_pct,
                creative_count
            FROM gold_brand_monthly_tbl
            WHERE {where_sql}
            ORDER BY month_start ASC, spend_usd DESC
            """,
            params,
        ).fetchdf()

        totals_df = con.execute(
            f"""
            SELECT
                brand_id,
                ROUND(SUM(spend_usd), 2) AS total_spend_usd,
                ROUND(SUM(impressions), 0) AS total_impressions,
                ROUND(AVG(audit_coverage_pct) * 100.0, 2) AS gold_audit_coverage_pct,
                MAX(creative_count) AS peak_creatives_per_month
            FROM gold_brand_monthly_tbl
            WHERE {where_sql}
            GROUP BY brand_id
            ORDER BY total_spend_usd DESC
            """,
            params,
        ).fetchdf()
    finally:
        con.close()

    total_spend = float(totals_df["total_spend_usd"].sum()) if not totals_df.empty else 0.0
    total_impr = float(totals_df["total_impressions"].sum()) if not totals_df.empty else 0.0
    live_audit = _compute_audit_coverage_by_brand(lakehouse)

    brands_out: list[dict[str, Any]] = []
    for _, row in totals_df.iterrows():
        b_id = str(row["brand_id"])
        sp = float(row["total_spend_usd"] or 0.0)
        imp = float(row["total_impressions"] or 0.0)
        live_cov = live_audit.get(b_id, {}).get("audit_coverage_pct", float(row["gold_audit_coverage_pct"] or 0.0))
        brands_out.append(
            {
                "brand_id": b_id,
                "total_spend_usd": round(sp, 2),
                "total_impressions": int(imp),
                "sos_pct": round(100.0 * sp / total_spend, 2) if total_spend > 0 else 0.0,
                "sov_pct": round(100.0 * imp / total_impr, 2) if total_impr > 0 else 0.0,
                "audit_coverage_pct": live_cov,
                "overridden_assets": live_audit.get(b_id, {}).get("overridden_assets", 0),
                "peak_creatives_per_month": int(row["peak_creatives_per_month"] or 0),
            }
        )

    avg_cov = (
        round(sum(b["audit_coverage_pct"] for b in brands_out) / len(brands_out), 2)
        if brands_out
        else 0.0
    )

    months = (
        sorted({str(m)[:7] for m in monthly_df["month_start"].tolist() if m is not None and str(m)})
        if not monthly_df.empty
        else []
    )
    date_window = {
        "start_month": months[0] if months else (start_date[:7] if start_date else None),
        "end_month": months[-1] if months else (end_date[:7] if end_date else None),
        "month_count": len(months),
    }

    co_mention_summary = dict(empty_co_mention)
    delivery_path = lakehouse / "gold" / "fct_ad_delivery_weekly"
    delivery_df = read_parquet_table(delivery_path, table_name="fct_ad_delivery_weekly") if delivery_path.exists() else pd.DataFrame()
    if not delivery_df.empty:
        con_cm = duckdb.connect(":memory:")
        try:
            con_cm.register("fct_delivery_tbl", delivery_df)
            cm_clauses = ["country_iso = ?"]
            cm_params: list[Any] = [country_iso]
            if start_date:
                cm_clauses.append("CAST(week_start AS VARCHAR) >= ?")
                cm_params.append(start_date)
            if end_date:
                cm_clauses.append("CAST(week_start AS VARCHAR) <= ?")
                cm_params.append(end_date)
            if canon_brands:
                placeholders = ", ".join(["?"] * len(canon_brands))
                cm_clauses.append(f"brand_id IN ({placeholders})")
                cm_params.extend(sorted(canon_brands))
            cm_where = " AND ".join(cm_clauses)
            cm_row = con_cm.execute(
                f"""
                SELECT
                    COUNT(DISTINCT occurrence_id) AS total_occurrences,
                    COUNT(DISTINCT CASE WHEN attribution_k > 1 THEN occurrence_id END) AS co_mention_occurrences,
                    ROUND(COALESCE(SUM(CASE WHEN attribution_k > 1 THEN spend_usd ELSE 0 END), 0), 2) AS co_mention_spend_usd
                FROM fct_delivery_tbl
                WHERE {cm_where}
                """,
                cm_params,
            ).fetchone()
            if cm_row:
                total_occ = int(cm_row[0] or 0)
                co_occ = int(cm_row[1] or 0)
                co_spend = float(cm_row[2] or 0.0)
                co_mention_summary = {
                    "co_mention_occurrences": co_occ,
                    "total_occurrences": total_occ,
                    "co_mention_spend_usd": round(co_spend, 2),
                    "co_mention_share_pct": round(100.0 * co_occ / max(1, total_occ), 1) if total_occ > 0 else 0.0,
                    "attribution_rule": "1/K equal split",
                }
        finally:
            con_cm.close()

    return {
        "status": "success",
        "country_iso": country_iso,
        "country_name": country_display_name(country_iso),
        "total_spend_usd": round(total_spend, 2),
        "total_impressions": int(total_impr),
        "audit_coverage_pct": avg_cov,
        "currency": "USD",
        "brands": brands_out,
        "monthly_series": _clean_records(monthly_df),
        "date_window": date_window,
        "co_mention_summary": co_mention_summary,
    }


def get_creative_themes_and_fatigue(
    country: str = "Germany",
    brand_id: str | None = None,
    start_month: str | None = None,
    end_month: str | None = None,
    fatigue_limit: int | None = 15,
) -> dict[str, Any]:
    """Computes category HHI, brand Jaccard overlap, Battleground vs Whitespace themes, and creative fatigue.

    Args:
        country: Target country name or ISO code (default: "Germany").
        brand_id: Optional brand identifier filter.
        start_month: Optional inclusive ISO date/month start filter (e.g. "2026-01" or "2026-01-01").
        end_month: Optional inclusive ISO date/month end filter (e.g. "2026-12" or "2026-12-31").
        fatigue_limit: Optional cap on returned `fatigue_alerts` (pass None for full pre-truncation list).

    Returns:
        Dict with `category_hhi`, `jaccard_overlaps`, `themes`, `scatter_points`, `fatigue_alerts`, and `fatigue_summary`.
    """
    lakehouse = get_lakehouse_root()
    country_iso = _safe_country_iso(country)
    start_date, end_date = _month_bounds_to_dates(start_month, end_month)
    theme_weekly = read_parquet_table(
        lakehouse / "gold" / "gold_theme_spend_weekly", table_name="gold_theme_spend_weekly"
    )
    dim_themes = read_parquet_table(_resolve_themes_path(lakehouse))
    assets_df = read_parquet_table(lakehouse / "silver" / "dim_creative_asset", table_name="dim_creative_asset")
    delivery_df = read_parquet_table(
        lakehouse / "gold" / "fct_ad_delivery_weekly", table_name="fct_ad_delivery_weekly"
    )

    empty_fatigue_summary = {
        "total_alerts_evaluated": 0,
        "total_fatigued_count": 0,
        "total_weekly_spend_at_risk_usd": 0.0,
    }

    if theme_weekly.empty:
        return {
            "status": "empty",
            "country_iso": country_iso,
            "country_name": country_display_name(country_iso),
            "category_hhi": 0.0,
            "hhi_concentration": "Competitive",
            "themes": [],
            "jaccard_overlaps": [],
            "scatter_points": [],
            "fatigue_alerts": [],
            "fatigue_summary": empty_fatigue_summary,
        }

    canon_brand = canonicalize_brand_id(brand_id) if brand_id else None

    con = duckdb.connect(":memory:")
    try:
        con.register("theme_weekly_tbl", theme_weekly)
        tw_clauses = ["country_iso = ?"]
        tw_params: list[Any] = [country_iso]
        if start_date:
            tw_clauses.append("CAST(week_start AS VARCHAR) >= ?")
            tw_params.append(start_date)
        if end_date:
            tw_clauses.append("CAST(week_start AS VARCHAR) <= ?")
            tw_params.append(end_date)
        tw_where = " AND ".join(tw_clauses)

        # 1. HHI over theme spend shares + Battleground vs Whitespace summary
        theme_summary = con.execute(
            f"""
            SELECT
                theme_id,
                theme_label,
                ROUND(SUM(theme_spend_usd), 2) AS total_spend_usd,
                ROUND(SUM(theme_impressions), 0) AS total_impressions,
                COUNT(DISTINCT brand_id) AS participating_brands,
                LIST(DISTINCT brand_id) AS brands
            FROM theme_weekly_tbl
            WHERE {tw_where}
            GROUP BY theme_id, theme_label
            ORDER BY total_spend_usd DESC
            """,
            tw_params,
        ).fetchdf()

        brand_theme_df = con.execute(
            f"""
            SELECT
                brand_id,
                theme_label,
                ROUND(SUM(theme_spend_usd), 2) AS spend_usd
            FROM theme_weekly_tbl
            WHERE {tw_where}
            GROUP BY brand_id, theme_label
            ORDER BY brand_id ASC, spend_usd DESC
            """,
            tw_params,
        ).fetchdf()
    finally:
        con.close()

    total_theme_spend = float(theme_summary["total_spend_usd"].sum()) if not theme_summary.empty else 0.0
    hhi = 0.0
    themes_out: list[dict[str, Any]] = []
    for _, row in theme_summary.iterrows():
        sp = float(row["total_spend_usd"] or 0.0)
        share = (100.0 * sp / total_theme_spend) if total_theme_spend > 0 else 0.0
        hhi += share * share
        n_brands = int(row["participating_brands"] or 0)
        scope = "shared_battleground" if n_brands >= 2 else "brand_exclusive_whitespace"
        raw_brands = row["brands"]
        brands_iter = raw_brands.tolist() if hasattr(raw_brands, "tolist") else (raw_brands or [])
        brands_list = sorted(str(b) for b in brands_iter)
        if canon_brand and canon_brand not in brands_list:
            continue
        themes_out.append(
            {
                "theme_id": str(row["theme_id"]),
                "theme_label": str(row["theme_label"]),
                "scope": scope,
                "participating_brands": n_brands,
                "brands": brands_list,
                "spend_usd": round(sp, 2),
                "impressions": int(row["total_impressions"] or 0),
                "share_pct": round(share, 2),
            }
        )

    # Brand-pair Jaccard similarity over active themes
    brand_to_themes: dict[str, set[str]] = {}
    for _, row in brand_theme_df.iterrows():
        if float(row["spend_usd"] or 0.0) > 0:
            brand_to_themes.setdefault(str(row["brand_id"]), set()).add(str(row["theme_label"]))

    brand_names = sorted(brand_to_themes.keys())
    jaccard_pairs: list[dict[str, Any]] = []
    for idx, b1 in enumerate(brand_names):
        for b2 in brand_names[idx + 1 :]:
            s1, s2 = brand_to_themes[b1], brand_to_themes[b2]
            union = s1 | s2
            sim = (len(s1 & s2) / len(union)) if union else 0.0
            jaccard_pairs.append(
                {
                    "brand_a": b1,
                    "brand_b": b2,
                    "jaccard_similarity": round(sim, 4),
                    "shared_themes": sorted(s1 & s2),
                }
            )

    # Creative lifespan & fatigue flags computed directly from country/date-filtered delivery rows
    fatigue_alerts: list[dict[str, Any]] = []
    if not delivery_df.empty:
        asset_meta: dict[str, dict[str, str]] = {}
        con_meta = duckdb.connect(":memory:")
        try:
            themes_path = _resolve_themes_path(lakehouse)
            live_view = register_live_dissection_view(
                con_meta,
                assets_path=lakehouse / "silver" / "dim_creative_asset",
                dissection_path=_resolve_dissection_path(lakehouse),
                overrides_dir=lakehouse / "overrides",
                themes_path=themes_path if themes_path.exists() else None,
            )
            meta_df = con_meta.execute(
                f"""
                SELECT
                    asset_id,
                    media_hash_key,
                    COALESCE(NULLIF(theme_label, ''), 'Unclustered') AS theme_label,
                    COALESCE(NULLIF(matched_brand_id, ''), NULLIF(evaluated_brand_id, ''), brand_id_raw) AS focal_brand_id
                FROM {live_view}
                """
            ).fetchdf()
            for _, mrow in meta_df.iterrows():
                asset_meta[str(mrow["asset_id"])] = {
                    "media_hash_key": str(mrow["media_hash_key"] or ""),
                    "theme_label": str(mrow["theme_label"] or "Unclustered"),
                    "focal_brand_id": str(mrow["focal_brand_id"] or ""),
                }
        finally:
            con_meta.close()

        del_work = delivery_df[delivery_df["country_iso"] == country_iso].copy()
        if start_date or end_date:
            week_str = del_work["week_start"].astype(str).str.slice(0, 10)
            if start_date:
                del_work = del_work[week_str >= start_date]
                week_str = del_work["week_start"].astype(str).str.slice(0, 10)
            if end_date:
                del_work = del_work[week_str <= end_date]
        if canon_brand:
            del_work = del_work[del_work["brand_id"] == canon_brand]

        if not del_work.empty:
            del_work["week_dt"] = pd.to_datetime(del_work["week_start"])
            for (aid_raw, bid_raw, ch_raw), grp in del_work.sort_values("week_dt").groupby(
                ["asset_id", "brand_id", "channel_group"]
            ):
                aid = str(aid_raw)
                bid = str(bid_raw)
                ch = str(ch_raw)
                n_weeks = int(grp["week_dt"].nunique())
                span_weeks = max(1, int((grp["week_dt"].max() - grp["week_dt"].min()).days // 7) + 1)
                weekly_impr = grp.groupby("week_dt")["impressions"].sum().sort_index()
                local_peak = float(weekly_impr.max()) if not weekly_impr.empty else 0.0
                local_recent = float(weekly_impr.tail(2).mean()) if not weekly_impr.empty else 0.0
                decay_ratio = round(local_recent / local_peak, 4) if local_peak > 0.0 else 1.0

                meta = asset_meta.get(aid, {})
                meta_focal = (meta.get("focal_brand_id") or "").strip()
                if "," in meta_focal:
                    parts = [p.strip() for p in meta_focal.split(",") if p.strip()]
                    focal_brand = bid if bid in parts else (parts[0] if parts else bid)
                else:
                    focal_brand = meta_focal or bid
                theme_lbl = meta.get("theme_label") or "Unclustered"
                peak_impr = round(local_peak, 2)
                recent_impr = round(local_recent, 2)
                is_fatigued = bool(span_weeks >= 8 and decay_ratio <= 0.55)
                age_weeks = span_weeks

                wearout_score = round(max(0.0, min(1.0, 1.0 - decay_ratio)), 3)
                short_id = aid[-8:] if len(aid) > 10 else aid
                fatigue_alerts.append(
                    {
                        "asset_id": aid,
                        "short_asset_id": short_id,
                        "brand_id": bid,
                        "focal_brand_id": focal_brand,
                        "theme_label": theme_lbl,
                        "channel_group": ch,
                        "active_weeks": n_weeks,
                        "span_weeks": age_weeks,
                        "spend_usd": round(float(grp["spend_usd"].sum()), 2),
                        "impressions": int(grp["impressions"].sum()),
                        "peak_weekly_impressions": peak_impr,
                        "recent_weekly_impressions": recent_impr,
                        "impression_decay_ratio": decay_ratio,
                        "first_week": str(grp["week_dt"].min().date()),
                        "last_week": str(grp["week_dt"].max().date()),
                        "wearout_score": wearout_score,
                        "is_fatigued": is_fatigued,
                    }
                )
            fatigue_alerts.sort(
                key=lambda x: (x["is_fatigued"], x["wearout_score"], x["spend_usd"]),
                reverse=True,
            )

    fatigued_rows = [a for a in fatigue_alerts if a["is_fatigued"]]
    fatigue_summary = {
        "total_alerts_evaluated": len(fatigue_alerts),
        "total_fatigued_count": len(fatigued_rows),
        "total_weekly_spend_at_risk_usd": round(
            sum(a["spend_usd"] / max(1, a["active_weeks"]) for a in fatigued_rows), 2
        ),
    }
    if fatigue_limit is not None:
        fatigue_alerts = fatigue_alerts[:fatigue_limit]

    scatter_points: list[dict[str, Any]] = []
    if not dim_themes.empty:
        active_t = dim_themes.copy()
        if "is_active_run" in active_t.columns:
            active_t = active_t[active_t["is_active_run"] == True]  # noqa: E712
        if not assets_df.empty and "media_hash_key" in active_t.columns:
            merged = active_t.merge(
                assets_df[["asset_id", "media_hash_key", "brand_id_raw", "media_type"]].drop_duplicates("media_hash_key"),
                on="media_hash_key",
                how="left",
            )
            if canon_brand:
                merged = merged[merged["brand_id_raw"] == canon_brand]
            scatter_points = _clean_records(merged.head(120))
        else:
            scatter_points = _clean_records(active_t.head(120))

    return {
        "status": "success",
        "country_iso": country_iso,
        "country_name": country_display_name(country_iso),
        "category_hhi": round(hhi, 2),
        "hhi_concentration": "High" if hhi >= 2500 else ("Moderate" if hhi >= 1500 else "Competitive"),
        "themes": themes_out,
        "jaccard_overlaps": jaccard_pairs,
        "scatter_points": scatter_points,
        "fatigue_alerts": fatigue_alerts,
        "fatigue_summary": fatigue_summary,
    }


def _summarize_delivery_group(grp: pd.DataFrame) -> dict[str, Any]:
    """Computes spend, impressions, and impression-decay wearout over a delivery slice."""
    work = grp.copy()
    work["week_dt"] = pd.to_datetime(work["week_start"])
    n_weeks = int(work["week_dt"].nunique())
    span_weeks = max(1, int((work["week_dt"].max() - work["week_dt"].min()).days // 7) + 1)
    weekly_impr = work.groupby("week_dt")["impressions"].sum().sort_index()
    local_peak = float(weekly_impr.max()) if not weekly_impr.empty else 0.0
    local_recent = float(weekly_impr.tail(2).mean()) if not weekly_impr.empty else 0.0
    decay_ratio = round(local_recent / local_peak, 4) if local_peak > 0.0 else 1.0
    is_fatigued = bool(span_weeks >= 8 and decay_ratio <= 0.55)
    wearout_score = round(max(0.0, min(1.0, 1.0 - decay_ratio)), 3)
    return {
        "spend_usd": round(float(work["spend_usd"].sum()), 2),
        "impressions": int(work["impressions"].sum()),
        "active_weeks": n_weeks,
        "span_weeks": span_weeks,
        "impression_decay_ratio": decay_ratio,
        "is_fatigued": is_fatigued,
        "wearout_score": wearout_score,
    }


def inspect_creative_evidence(
    asset_id: str | None = None,
    brand_id: str | None = None,
    hook_type: str | None = None,
    only_overridden: bool = False,
    limit: int = 100,
    country: str | None = None,
) -> dict[str, Any]:
    """Queries the live DuckDB creative view (`vw_live_creative_dissection`) combining Vision v2 & HITL overrides.

    Args:
        asset_id: Optional exact creative asset identifier.
        brand_id: Optional brand filter (`matched_brand_id` or `evaluated_brand_id`).
        hook_type: Optional hook classification filter (`offer_first`, `product_demo`, etc.).
        only_overridden: If True, returns only creatives with human overrides.
        limit: Maximum creative cards returned (default 100, max 200).
        country: Optional market name or ISO code (`None` or `'all'` = All Markets).

    Returns:
        Dict with `items` (each containing `media_endpoint` and live `has_human_override` status) and `audit_summary`.
    """
    lakehouse = get_lakehouse_root()
    raw_country = country.strip() if country and country.strip() else None
    target_country_iso = (
        _safe_country_iso(raw_country)
        if raw_country and raw_country.lower() not in ("all", "all markets")
        else None
    )
    display_country = country_display_name(target_country_iso) if target_country_iso else "All Markets"

    con = duckdb.connect(":memory:")
    try:
        themes_path = _resolve_themes_path(lakehouse)
        view_name = register_live_dissection_view(
            con,
            assets_path=lakehouse / "silver" / "dim_creative_asset",
            dissection_path=_resolve_dissection_path(lakehouse),
            overrides_dir=lakehouse / "overrides",
            themes_path=themes_path if themes_path.exists() else None,
        )
        clauses: list[str] = []
        params: list[Any] = []
        exact_aid = ""
        if asset_id:
            exact_aid = asset_id.strip()
            clauses.append("(asset_id = ? OR STARTS_WITH(LOWER(asset_id), LOWER(?)) OR LOWER(asset_id) LIKE LOWER(?))")
            params.extend([exact_aid, exact_aid, f"%{exact_aid}"])
        if brand_id:
            raw_brand_filter = brand_id.strip()
            if raw_brand_filter.lower() in ("unverified / other", "unverified", "other"):
                clauses.append(
                    "(belongs_to_brand = FALSE OR COALESCE(NULLIF(matched_brand_id, ''), '') = 'Unverified / Other')"
                )
            else:
                canon = canonicalize_brand_id(raw_brand_filter) or raw_brand_filter
                clauses.append(
                    "("
                    "belongs_to_brand = TRUE AND "
                    "list_contains("
                    "string_split("
                    "COALESCE(NULLIF(matched_brand_id, ''), NULLIF(evaluated_brand_id, ''), brand_id_raw), ','"
                    "), ?"
                    ")"
                    ")"
                )
                params.append(canon)
        if hook_type:
            clauses.append("LOWER(COALESCE(hook_type, '')) = LOWER(?)")
            params.append(hook_type.strip())
        if only_overridden:
            clauses.append("has_human_override = TRUE")

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        order_prefix = "(asset_id = ?) DESC, " if exact_aid else ""
        order_params = [exact_aid] if exact_aid else []
        df = con.execute(
            f"""
            SELECT *
            FROM {view_name}
            {where_sql}
            ORDER BY {order_prefix}has_human_override DESC, confidence DESC, asset_id ASC
            LIMIT ?
            """,
            [*params, *order_params, max(1, min(int(limit), 200))],
        ).fetchdf()

        summary_row = con.execute(
            f"""
            SELECT
                COUNT(DISTINCT asset_id) AS total_assets,
                COUNT(DISTINCT CASE WHEN belongs_to_brand = TRUE THEN asset_id END) AS verified_assets,
                COUNT(DISTINCT CASE WHEN has_human_override = TRUE THEN asset_id END) AS overridden_assets
            FROM {view_name}
            """
        ).fetchone()
    finally:
        con.close()

    items = _clean_records(df)
    item_aids = {str(item["asset_id"]) for item in items if item.get("asset_id")}
    item_mkeys = {
        str(item["media_hash_key"])
        for item in items
        if item.get("media_hash_key") is not None and str(item["media_hash_key"])
    }

    delivery_by_asset_brand: dict[tuple[str, str], dict[str, Any]] = {}
    delivery_by_asset: dict[str, dict[str, Any]] = {}
    delivery_path = lakehouse / "gold" / "fct_ad_delivery_weekly"
    if item_aids and delivery_path.exists():
        delivery_df = read_parquet_table(delivery_path, table_name="fct_ad_delivery_weekly")
        if not delivery_df.empty and "asset_id" in delivery_df.columns:
            del_sub = delivery_df[delivery_df["asset_id"].astype(str).isin(item_aids)].copy()
            if target_country_iso and "country_iso" in del_sub.columns:
                del_sub = del_sub[del_sub["country_iso"] == target_country_iso]
            if not del_sub.empty:
                for (aid_raw, bid_raw), grp in del_sub.groupby(["asset_id", "brand_id"]):
                    delivery_by_asset_brand[(str(aid_raw), str(bid_raw))] = _summarize_delivery_group(grp)
                for aid_raw, grp in del_sub.groupby("asset_id"):
                    delivery_by_asset[str(aid_raw)] = _summarize_delivery_group(grp)

    theme_scope_map: dict[str, str] = {}
    if item_mkeys and themes_path.exists():
        dim_themes = read_parquet_table(themes_path)
        if not dim_themes.empty and "media_hash_key" in dim_themes.columns and "theme_scope" in dim_themes.columns:
            active_t = (
                dim_themes[dim_themes["is_active_run"] == True]  # noqa: E712
                if "is_active_run" in dim_themes.columns
                else dim_themes
            )
            active_filtered = active_t[active_t["media_hash_key"].astype(str).isin(item_mkeys)]
            for trow in active_filtered.to_dict(orient="records"):
                raw_m = trow.get("media_hash_key")
                tscope = trow.get("theme_scope")
                mkey = str(raw_m) if raw_m is not None and pd.notna(raw_m) else ""
                if mkey and tscope is not None and pd.notna(tscope) and str(tscope):
                    theme_scope_map[mkey] = str(tscope)

    requested_brand_canon = (
        canonicalize_brand_id(brand_id.strip())
        if brand_id and brand_id.strip().lower() not in ("unverified / other", "unverified", "other")
        else None
    )
    for item in items:
        aid = str(item["asset_id"])
        item["short_asset_id"] = aid[-8:] if len(aid) > 10 else aid
        item["media_endpoint"] = f"/api/v1/media/{aid}"
        item["country_name"] = display_country
        mkey = str(item.get("media_hash_key") or "")
        focal_brand = str(
            item.get("matched_brand_id")
            or item.get("evaluated_brand_id")
            or item.get("brand_id_raw")
            or ""
        )
        raw_brand = str(item.get("brand_id_raw") or "")
        comention_match = (
            delivery_by_asset_brand.get((aid, requested_brand_canon))
            if requested_brand_canon and "," in focal_brand
            else None
        )
        dmatch = (
            comention_match
            or delivery_by_asset_brand.get((aid, focal_brand))
            or delivery_by_asset_brand.get((aid, raw_brand))
            or delivery_by_asset.get(aid)
        )
        if dmatch is not None:
            item["spend_usd"] = dmatch["spend_usd"]
            item["impressions"] = dmatch["impressions"]
            item["is_fatigued"] = dmatch["is_fatigued"]
            item["impression_decay_ratio"] = dmatch["impression_decay_ratio"]
            item["active_weeks"] = dmatch["active_weeks"]
            item["wearout_score"] = dmatch["wearout_score"]
        else:
            item["spend_usd"] = None
            item["impressions"] = None
            item["is_fatigued"] = False
            item["impression_decay_ratio"] = None
            item["active_weeks"] = None
            item["wearout_score"] = None
        item["theme_scope"] = theme_scope_map.get(mkey)

    total_assets = int(summary_row[0] or 0) if summary_row else 0
    verified_assets = int(summary_row[1] or 0) if summary_row else 0
    overridden_assets = int(summary_row[2] or 0) if summary_row else 0
    coverage_pct = round(100.0 * verified_assets / max(1, total_assets), 2)

    return {
        "status": "success",
        "count": len(items),
        "audit_summary": {
            "total_assets": total_assets,
            "verified_assets": verified_assets,
            "overridden_assets": overridden_assets,
            "audit_coverage_pct": coverage_pct,
        },
        "items": items,
    }


def apply_creative_human_override(
    *,
    target_key_type: OverrideTargetType = "asset_id",
    target_key_value: str,
    field_name: OverrideFieldName = "matched_brand_id",
    human_value: str,
    reviewer: str = "analyst",
    reason: str = "",
    ai_value: str | None = None,
) -> dict[str, Any]:
    """Atomically persists a human override (`<50ms`), clears stale caches, and returns the updated live view."""
    t0 = time.perf_counter()
    lakehouse = get_lakehouse_root()
    store = HumanOverrideStore(lakehouse / "overrides")
    record = store.write_override(
        target_key_type=target_key_type,
        target_key_value=target_key_value,
        field_name=field_name,
        human_value=human_value,
        reviewer=reviewer,
        reason=reason,
        ai_value=ai_value,
    )
    REPORT_CACHE.clear()

    asset_filter = target_key_value if target_key_type == "asset_id" else None
    query_limit = 10 if target_key_type == "asset_id" else 50
    live = inspect_creative_evidence(asset_id=asset_filter, limit=query_limit)
    if target_key_type == "asset_id":
        live_items = [i for i in live["items"] if i.get("asset_id") == target_key_value]
    elif target_key_type == "media_hash_key":
        live_items = [i for i in live["items"] if i.get("media_hash_key") == target_key_value]
    elif target_key_type == "theme_label":
        live_items = [
            i
            for i in live["items"]
            if i.get("theme_label") in (target_key_value, human_value)
            or i.get("raw_theme_label") == target_key_value
        ]
    else:
        live_items = live["items"]

    latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return {
        "status": "success",
        "latency_ms": latency_ms,
        "override": record.model_dump(mode="json"),
        "updated_items": live_items,
        "audit_summary": live["audit_summary"],
    }


def list_available_mmm_scopes() -> list[dict[str, str]]:
    """Lists pre-computed `brand_id_country_iso` MMM artifact scopes available in the lakehouse."""
    lakehouse = get_lakehouse_root()
    mmm_root = lakehouse / "gold" / "mmm_artifacts"
    if not mmm_root.exists():
        return []
    scopes: list[dict[str, str]] = []
    for child in sorted(mmm_root.iterdir()):
        if child.is_dir() and (child / "response_curves.json").exists():
            parts = child.name.rsplit("_", 1)
            if len(parts) == 2:
                scopes.append({"brand_id": parts[0], "country_iso": parts[1], "scope_key": child.name})
    return scopes


def _normalize_mmm_proposed_spend(
    proposed: dict[str, float] | None,
    valid_channels: set[str],
) -> dict[str, float] | None:
    """Normalizes friendly channel names (e.g. 'Display', 'YouTube') to canonical MMM keys."""
    if proposed is None:
        return None
    if not proposed:
        return {}
    out: dict[str, float] = {}
    alias_rules = (
        ({"meta", "facebook", "instagram", "paid_social"}, "own_spend_meta_usd"),
        ({"youtube", "yt"}, "own_spend_youtube_usd"),
        ({"tiktok", "tt", "short", "shorts"}, "own_spend_tiktok_usd"),
        ({"display", "programmatic", "banner"}, "own_spend_display_usd"),
    )
    for raw_key, raw_val in proposed.items():
        stripped = str(raw_key).strip()
        if stripped in valid_channels:
            out[stripped] = float(raw_val)
            continue
        lower = stripped.lower()
        key_tokens = set(re.findall(r"[a-z0-9]+", lower))
        if {"paid", "social"}.issubset(key_tokens):
            key_tokens.add("paid_social")
        mapped: str | None = None
        for tokens, target_key in alias_rules:
            if key_tokens & tokens:
                mapped = target_key
                break
        if mapped and mapped in valid_channels:
            out[mapped] = float(raw_val)
    return out


def _infer_mmm_capabilities(
    lakehouse: Path,
    primary_curves: dict[str, Any],
) -> tuple[bool, str]:
    """Infers `(has_conversions_panel, dataset_mode)` from primary MMM curves & lakehouse markers."""
    primary_is_proxy = bool(primary_curves.get("is_proxy_outcome", False)) or (
        str(primary_curves.get("outcome_metric_name") or "").strip().lower() == "google_trends_index"
    )
    has_conversions_panel = not primary_is_proxy
    is_real_public = (
        primary_is_proxy
        or bool(primary_curves.get("is_spend_modeled", False))
        or (lakehouse / "apify_ledger.csv").exists()
    )
    dataset_mode = "real_public" if is_real_public else "synthetic_dgp"
    return has_conversions_panel, dataset_mode


def run_mmm_what_if_simulation(
    brand_id: str = "BMW",
    country: str = "Germany",
    total_budget_usd: float | None = None,
    proposed_spend_by_channel: dict[str, float] | None = None,
    optimize: bool = False,
    panel_type: str = "conversions",
) -> dict[str, Any]:
    """Executes pure-Python MMM budget simulation over pre-computed Bayesian response curves.

    Calling with `proposed_spend_by_channel=None` and `optimize=False` returns the lakehouse
    `baseline_weekly_spend_usd` across all four channels (`own_spend_meta_usd`,
    `own_spend_youtube_usd`, `own_spend_tiktok_usd`, `own_spend_display_usd`). To model a custom
    channel shift without user-supplied spend numbers, call once with
    `proposed_spend_by_channel=None` to inspect baseline channel spends, compute the target weekly
    USD per channel, and call a second time with `proposed_spend_by_channel` (accepts canonical
    `own_spend_*_usd` keys or `"Meta"`, `"YouTube"`, `"TikTok"`, `"Display"`).

    Args:
        brand_id: Target brand identifier (default: "BMW").
        country: Target country name or ISO code (default: "Germany").
        total_budget_usd: Optional weekly total budget override in USD.
        proposed_spend_by_channel: Optional per-channel weekly USD spend proposal.
        optimize: If True, computes marginal-utility optimal channel budget split.
        panel_type: Outcome panel mode ("conversions" or "google_trends_proxy").

    Returns:
        Dict with MMM channel 90% HDI ROAS intervals, budget simulation lift, ladder diagnostics,
        theme attribution, and explicit proxy/modeled-spend disclaimer fields.
    """
    lakehouse = get_lakehouse_root()
    canon_brand = canonicalize_brand_id(brand_id)
    country_iso = _safe_country_iso(country)
    scope_dir = lakehouse / "gold" / "mmm_artifacts" / f"{canon_brand}_{country_iso}"

    using_fallback_scope = False
    if not (scope_dir / "response_curves.json").exists():
        de_fallback = lakehouse / "gold" / "mmm_artifacts" / f"{canon_brand}_DE"
        if (de_fallback / "response_curves.json").exists():
            scope_dir = de_fallback
            using_fallback_scope = True
        else:
            scopes = list_available_mmm_scopes()
            if not scopes:
                return {
                    "status": "not_found",
                    "message": "No pre-computed MMM artifacts found in lakehouse/gold/mmm_artifacts.",
                }
            scope_dir = lakehouse / "gold" / "mmm_artifacts" / scopes[0]["scope_key"]
            using_fallback_scope = True

    primary_curves_path = scope_dir / "response_curves.json"
    primary_curves = json.loads(primary_curves_path.read_text(encoding="utf-8"))
    has_conversions_panel, dataset_mode = _infer_mmm_capabilities(lakehouse, primary_curves)

    req_panel = panel_type.lower().strip()
    if req_panel == "auto":
        requested_proxy = not has_conversions_panel
    else:
        requested_proxy = req_panel in ("google_trends_proxy", "proxy")

    if requested_proxy and (scope_dir / "response_curves_proxy.json").exists():
        curves_path = scope_dir / "response_curves_proxy.json"
        diagnostics_path = (
            scope_dir / "mmm_diagnostics_proxy.json"
            if (scope_dir / "mmm_diagnostics_proxy.json").exists()
            else scope_dir / "mmm_diagnostics.json"
        )
    else:
        curves_path = primary_curves_path
        diagnostics_path = scope_dir / "mmm_diagnostics.json"

    response_curves = (
        primary_curves
        if curves_path == primary_curves_path
        else json.loads(curves_path.read_text(encoding="utf-8"))
    )
    diagnostics = (
        json.loads(diagnostics_path.read_text(encoding="utf-8")) if diagnostics_path.exists() else {}
    )

    is_proxy = (
        requested_proxy
        or bool(response_curves.get("is_proxy_outcome", False))
        or (not has_conversions_panel)
    )
    if is_proxy:
        response_curves = {
            **response_curves,
            "is_proxy_outcome": True,
            "roas_claim_blocked": True,
            "roi_label": "proxy_index_only",
            "outcome_metric_name": "google_trends_index",
            "disclaimer": (
                "PROXY OUTCOME GUARDRAIL: Calibrated against Search Trends Index rather than verified financial conversions. "
                "Dollar ROAS claims and profit assertions are BLOCKED."
            ),
        }

    champion_tier = str(
        response_curves.get("champion_tier")
        or diagnostics.get("champion_tier")
        or "tier3_bayesian_pymc_nutpie"
    )
    active_channels = list((response_curves.get("channels") or {}).keys())
    valid_channels = set(active_channels)
    normalized_proposed = _normalize_mmm_proposed_spend(proposed_spend_by_channel, valid_channels)
    effective_proposed = (
        {}
        if (not optimize and not normalized_proposed and total_budget_usd is None)
        else normalized_proposed
    )
    simulation = simulate_budget_reallocation(
        response_curves,
        proposed_spend_by_channel=effective_proposed,
        total_budget_usd=total_budget_usd,
        optimize=optimize,
    )

    return {
        "status": "success",
        "requested_scope": {"brand_id": canon_brand, "country_iso": country_iso},
        "artifact_scope": {
            "brand_id": response_curves.get("brand_id"),
            "country_iso": response_curves.get("country_iso"),
            "used_fallback_scope": using_fallback_scope,
        },
        "panel_type": "google_trends_proxy" if is_proxy else "conversions",
        "has_conversions_panel": has_conversions_panel,
        "dataset_mode": dataset_mode,
        "champion_tier": champion_tier,
        "active_channels": active_channels,
        "is_proxy_outcome": is_proxy,
        "is_spend_modeled": bool(response_curves.get("is_spend_modeled", False)),
        "roas_claim_blocked": bool(response_curves.get("roas_claim_blocked", is_proxy)),
        "roi_label": response_curves.get("roi_label", "incremental_roas"),
        "disclaimer": response_curves.get("disclaimer", ""),
        "channels": response_curves.get("channels", {}),
        "theme_attribution": response_curves.get("theme_attribution", []),
        "ladder_comparison": diagnostics.get("ladder_comparison", []),
        "simulation": simulation,
        "available_scopes": list_available_mmm_scopes(),
    }


def _resolve_channel_brand_id(channel_title: Any) -> str | None:
    """Maps a YouTube channel title to its canonical brand_id if matched."""
    raw = str(channel_title or "").strip()
    if not raw:
        return None
    canon = canonicalize_brand_id(raw)
    if canon:
        return canon
    lower = raw.lower()
    if re.search(r"\bbmw\b", lower):
        return "BMW"
    if re.search(r"\b(mercedes|mercedes-benz|amg)\b", lower):
        return "Mercedes-Benz"
    if re.search(r"\baudi\b", lower):
        return "Audi"
    if re.search(r"\bporsche\b", lower):
        return "Porsche"
    return None


def get_velocity_breakout_alerts_and_ops(
    top_k: int = 12,
    brand_id: str | None = None,
) -> dict[str, Any]:
    """Returns Velocity breakout predictions, PSI drift diagnostics, FinOps spend summary, and Vision Eval gates.

    Args:
        top_k: Maximum number of breakout queue items returned (default 12).
        brand_id: Optional canonical brand identifier filter (e.g. "BMW", "Mercedes-Benz").

    Returns:
        Dict with `breakout_queue`, `drift_report`, `finops_summary`, and `vision_eval_status`.
    """
    vel_dir = get_velocity_gold_dir()
    scores_path = vel_dir / "velocity_scores.parquet"
    drift_path = vel_dir / "drift_report.json"

    scores_df = read_parquet_table(scores_path) if scores_path.exists() else pd.DataFrame()
    drift_report: dict[str, Any] = (
        json.loads(drift_path.read_text(encoding="utf-8")) if drift_path.exists() else {}
    )

    breakout_items: list[dict[str, Any]] = []
    if not scores_df.empty:
        scores_df = scores_df.copy()
        resolved_brands = (
            scores_df["channel_title"].map(_resolve_channel_brand_id)
            if "channel_title" in scores_df.columns
            else pd.Series([None] * len(scores_df), index=scores_df.index)
        )
        if "brand_id" in scores_df.columns:
            existing_canon = scores_df["brand_id"].map(
                lambda val: (canonicalize_brand_id(str(val)) or str(val).strip())
                if val is not None and pd.notna(val) and str(val).strip()
                else None
            )
            scores_df["brand_id"] = existing_canon.where(existing_canon.notna(), resolved_brands)
        elif "channel_title" in scores_df.columns:
            scores_df["brand_id"] = resolved_brands
        if brand_id and brand_id.strip():
            target_brand = canonicalize_brand_id(brand_id) or brand_id.strip()
            if "brand_id" in scores_df.columns:
                scores_df = scores_df[scores_df["brand_id"] == target_brand]
            else:
                scores_df = scores_df.iloc[0:0]
        if not scores_df.empty:
            sorted_df = scores_df.sort_values("breakout_prob", ascending=False).head(max(1, min(int(top_k), 100)))
            breakout_items = _clean_records(sorted_df)

    ledger_candidates = [
        Path(configs.INTEL_LAKEHOUSE_DIR) / "costs_ledger.csv",
        Path(configs.INTEL_LAKEHOUSE_DIR).parent / "costs_ledger.csv",
        Path("costs_ledger.csv"),
    ]
    ledger_path = next((p for p in ledger_candidates if p.exists()), ledger_candidates[0])
    finops = summarize_ledger(ledger_path)
    finops["total_estimated_cost_usd"] = finops.get("total_cost_usd", 0.0)

    eval_cases = load_golden_manifest(DEFAULT_GOLDEN_MANIFEST_PATH) if DEFAULT_GOLDEN_MANIFEST_PATH.exists() else []
    eval_summary = {
        "benchmark_name": "Golden Vision Eval v1",
        "total_cases": len(eval_cases),
        "positive_cases": sum(1 for c in eval_cases if c.expected_belongs_to_brand),
        "negative_trap_cases": sum(1 for c in eval_cases if not c.expected_belongs_to_brand),
        "gates": {"min_brand_f1": 0.85, "max_fpr": 0.15, "min_hook_accuracy": 0.80},
        "manifest_present": DEFAULT_GOLDEN_MANIFEST_PATH.exists(),
    }

    return {
        "status": "success",
        "velocity_source_dir": str(vel_dir),
        "total_scored_videos": len(scores_df),
        "predicted_breakouts": int(scores_df["is_predicted_breakout"].sum()) if "is_predicted_breakout" in scores_df.columns else 0,
        "breakout_queue": breakout_items,
        "drift_report": drift_report,
        "finops_summary": finops,
        "vision_eval": eval_summary,
    }


def get_portal_system_health(
    top_k: int = 20,
    brand_id: str | None = None,
) -> dict[str, Any]:
    """Assembles suite-wide System Health across Lakehouse, Creative Vision/HITL, MMM, and Velocity Ops."""
    base = get_velocity_breakout_alerts_and_ops(top_k=top_k, brand_id=brand_id)
    lakehouse = get_lakehouse_root()

    # 1. Paid Lakehouse & 1/K Attribution Integrity
    gold_path = lakehouse / "gold" / "gold_brand_monthly"
    delivery_path = lakehouse / "gold" / "fct_ad_delivery_weekly"
    gold_df = read_parquet_table(gold_path, table_name="gold_brand_monthly") if gold_path.exists() else pd.DataFrame()
    delivery_df = (
        read_parquet_table(delivery_path, table_name="fct_ad_delivery_weekly")
        if delivery_path.exists()
        else pd.DataFrame()
    )

    markets: list[str] = []
    brand_count = 0
    months: list[str] = []
    market_checks: list[dict[str, Any]] = []
    if not gold_df.empty:
        markets = sorted(gold_df["country_iso"].dropna().astype(str).unique().tolist())
        brand_count = int(gold_df["brand_id"].nunique())
        months = sorted({str(m)[:7] for m in gold_df["month_start"].tolist() if m is not None and str(m)})
        for c_iso in markets:
            m_df = gold_df[gold_df["country_iso"] == c_iso]
            m_spend = float(m_df["spend_usd"].sum())
            m_impr = int(m_df["impressions"].sum())
            b_grp = m_df.groupby("brand_id")[["spend_usd", "impressions"]].sum()
            sos_sum_pct = (
                round(sum(100.0 * float(r["spend_usd"]) / m_spend for _, r in b_grp.iterrows()), 2)
                if m_spend > 0
                else 0.0
            )
            sov_sum_pct = (
                round(sum(100.0 * float(r["impressions"]) / m_impr for _, r in b_grp.iterrows()), 2)
                if m_impr > 0
                else 0.0
            )
            market_checks.append(
                {
                    "country_iso": c_iso,
                    "country_name": country_display_name(c_iso),
                    "total_spend_usd": round(m_spend, 2),
                    "total_impressions": m_impr,
                    "sos_sum_pct": sos_sum_pct,
                    "sov_sum_pct": sov_sum_pct,
                }
            )

    weekly_delivery_rows = len(delivery_df)
    iso_weeks = int(delivery_df["week_start"].nunique()) if not delivery_df.empty else 0
    latest_week = str(delivery_df["week_start"].max())[:10] if not delivery_df.empty else None
    total_occurrences = int(delivery_df["occurrence_id"].nunique()) if not delivery_df.empty else 0
    co_mention_occurrences = (
        int(delivery_df.loc[delivery_df["attribution_k"] > 1, "occurrence_id"].nunique())
        if not delivery_df.empty and "attribution_k" in delivery_df.columns
        else 0
    )
    attribution_conservation_passed = bool(
        market_checks
        and all(
            abs(m["sos_sum_pct"] - 100.0) <= 0.05 and abs(m["sov_sum_pct"] - 100.0) <= 0.05
            for m in market_checks
        )
    )
    lakehouse_health = {
        "markets": markets,
        "market_count": len(markets),
        "brand_count": brand_count,
        "month_count": len(months),
        "start_month": months[0] if months else None,
        "end_month": months[-1] if months else None,
        "weekly_delivery_rows": weekly_delivery_rows,
        "iso_weeks": iso_weeks,
        "latest_week": latest_week,
        "total_occurrences": total_occurrences,
        "co_mention_occurrences": co_mention_occurrences,
        "market_checks": market_checks,
        "attribution_conservation_passed": attribution_conservation_passed,
        "status": (
            "healthy"
            if len(markets) >= 3 and weekly_delivery_rows > 0 and attribution_conservation_passed
            else "warning"
        ),
    }

    # 2. Creative Vision & Live DuckDB HITL Audit Health
    total_assets = 0
    verified_assets = 0
    overridden_assets = 0
    assets_path = lakehouse / "silver" / "dim_creative_asset"
    if assets_path.exists():
        con = duckdb.connect(":memory:")
        try:
            themes_path = _resolve_themes_path(lakehouse)
            view_name = register_live_dissection_view(
                con,
                assets_path=assets_path,
                dissection_path=_resolve_dissection_path(lakehouse),
                overrides_dir=lakehouse / "overrides",
                themes_path=themes_path if themes_path.exists() else None,
            )
            row = con.execute(
                f"""
                SELECT
                    COUNT(DISTINCT asset_id) AS total_assets,
                    COUNT(DISTINCT CASE WHEN belongs_to_brand = TRUE THEN asset_id END) AS verified_assets,
                    COUNT(DISTINCT CASE WHEN has_human_override = TRUE THEN asset_id END) AS overridden_assets
                FROM {view_name}
                """
            ).fetchone()
            if row:
                total_assets = int(row[0] or 0)
                verified_assets = int(row[1] or 0)
                overridden_assets = int(row[2] or 0)
        finally:
            con.close()

    quarantined_unverified = max(0, total_assets - verified_assets)
    audit_coverage_pct = round(100.0 * verified_assets / max(1, total_assets), 2) if total_assets > 0 else 0.0
    creative_audit_health = {
        "total_assets": total_assets,
        "verified_assets": verified_assets,
        "quarantined_unverified_assets": quarantined_unverified,
        "overridden_assets": overridden_assets,
        "audit_coverage_pct": audit_coverage_pct,
        "status": (
            "healthy"
            if base.get("vision_eval", {}).get("manifest_present") and audit_coverage_pct >= 90.0
            else "warning"
        ),
    }

    # 3. Bayesian MMM Readiness & Convergence Governance Matrix
    target_brands = ("BMW", "Mercedes-Benz", "Audi", "Porsche")
    target_markets = ("DE", "GB", "FR")
    mmm_root = lakehouse / "gold" / "mmm_artifacts"
    brand_rows: list[dict[str, Any]] = []
    detected_dataset_mode = "real_public" if (lakehouse / "apify_ledger.csv").exists() else "synthetic_dgp"
    for b_name in target_brands:
        native_markets = [
            m for m in target_markets if (mmm_root / f"{b_name}_{m}" / "response_curves.json").exists()
        ]
        fallback_markets = [m for m in target_markets if m not in native_markets]
        diag_dir: Path | None = None
        if (mmm_root / f"{b_name}_DE" / "response_curves.json").exists():
            diag_dir = mmm_root / f"{b_name}_DE"
        elif native_markets:
            diag_dir = mmm_root / f"{b_name}_{native_markets[0]}"

        diag_data: dict[str, Any] = {}
        if diag_dir and (diag_dir / "mmm_diagnostics.json").exists():
            diag_data = json.loads((diag_dir / "mmm_diagnostics.json").read_text(encoding="utf-8"))
        if diag_dir and (diag_dir / "response_curves.json").exists():
            rc_sample = json.loads((diag_dir / "response_curves.json").read_text(encoding="utf-8"))
            _, mode_sample = _infer_mmm_capabilities(lakehouse, rc_sample)
            if mode_sample == "real_public":
                detected_dataset_mode = "real_public"

        ladder = diag_data.get("ladder_comparison") or []
        tier3 = next((r for r in ladder if r.get("tier") == "tier3_bayesian_pymc_nutpie"), {})
        tier2 = next((r for r in ladder if r.get("tier") == "tier2_ridge_adstock_hill"), {})
        proxy_armed = bool(
            native_markets
            and all((mmm_root / f"{b_name}_{m}" / "response_curves_proxy.json").exists() for m in native_markets)
        )

        # Check convergence across all native scopes for this brand
        scope_convergences: list[bool] = []
        for m in native_markets:
            m_diag_path = mmm_root / f"{b_name}_{m}" / "mmm_diagnostics.json"
            if not m_diag_path.exists():
                scope_convergences.append(False)
                continue
            m_diag = json.loads(m_diag_path.read_text(encoding="utf-8"))
            if "convergence_passed" in m_diag:
                scope_convergences.append(bool(m_diag["convergence_passed"]))
            else:
                m_t3 = next(
                    (r for r in (m_diag.get("ladder_comparison") or []) if r.get("tier") == "tier3_bayesian_pymc_nutpie"),
                    {},
                )
                scope_convergences.append(bool(m_t3.get("convergence_passed", False)))
        brand_converged = bool(scope_convergences and all(scope_convergences))

        brand_rows.append(
            {
                "brand_id": b_name,
                "native_markets": native_markets,
                "fallback_markets": fallback_markets,
                "champion_tier": diag_data.get("champion_tier") or "tier3_bayesian_pymc_nutpie",
                "tier3_r2": _finite_float(tier3.get("r2")),
                "tier3_mape_pct": _finite_float(tier3.get("mape_pct")),
                "tier2_r2": _finite_float(tier2.get("r2")),
                "chains": int(tier3["chains"]) if tier3.get("chains") is not None else None,
                "draws": int(tier3["draws"]) if tier3.get("draws") is not None else None,
                "max_rhat": _finite_float(tier3.get("max_rhat")),
                "min_ess": _finite_float(tier3.get("min_ess")),
                "divergences": int(tier3["divergences"]) if tier3.get("divergences") is not None else None,
                "convergence_passed": brand_converged,
                "proxy_guardrail_armed": proxy_armed,
            }
        )

    native_scope_count = sum(len(r["native_markets"]) for r in brand_rows)
    total_target_scopes = len(target_brands) * len(target_markets)
    fallback_scope_count = total_target_scopes - native_scope_count
    all_converged = bool(brand_rows and all(bool(r["convergence_passed"]) for r in brand_rows))
    proxy_guardrail_armed = bool(brand_rows and all(bool(r["proxy_guardrail_armed"]) for r in brand_rows))
    mmm_governance = {
        "native_scope_count": native_scope_count,
        "total_target_scopes": total_target_scopes,
        "fallback_scope_count": fallback_scope_count,
        "all_converged": all_converged,
        "proxy_guardrail_armed": proxy_guardrail_armed,
        "dataset_mode": detected_dataset_mode,
        "brands": brand_rows,
        "status": "healthy" if fallback_scope_count == 0 and all_converged else "warning",
    }

    base["suite_health"] = {
        "lakehouse": lakehouse_health,
        "creative_audit": creative_audit_health,
        "mmm_governance": mmm_governance,
    }
    return base


def get_portal_overview(
    country: str = "Germany",
    brand_id: str = "BMW",
    start_month: str | None = None,
    end_month: str | None = None,
) -> dict[str, Any]:
    """Assembles unified executive KPIs across Lakehouse Gold, MMM, Velocity, and HITL audit coverage."""
    canon_brand = canonicalize_brand_id(brand_id) or "BMW"
    country_iso = _safe_country_iso(country)
    country_name = country_display_name(country_iso)

    sos_market = query_federated_sos_sov(country=country, start_month=start_month, end_month=end_month)
    themes_market = get_creative_themes_and_fatigue(
        country=country, start_month=start_month, end_month=end_month, fatigue_limit=None
    )
    ops = get_velocity_breakout_alerts_and_ops(top_k=5)
    ops_brand = get_velocity_breakout_alerts_and_ops(top_k=50, brand_id=canon_brand)
    mmm = run_mmm_what_if_simulation(
        brand_id=canon_brand, country=country, optimize=False, panel_type="auto"
    )
    lakehouse = get_lakehouse_root()
    live_audit = _compute_audit_coverage_by_brand(lakehouse)
    brand_audit = _compute_brand_asset_audit_counts(lakehouse, canon_brand)

    market_total_spend = float(sos_market.get("total_spend_usd", 0.0) or 0.0)
    market_total_impr = int(sos_market.get("total_impressions", 0) or 0)
    brand_row = next(
        (b for b in sos_market.get("brands", []) if b.get("brand_id") == canon_brand),
        None,
    )
    brand_spend = float(brand_row.get("total_spend_usd", 0.0)) if brand_row else 0.0
    brand_impr = int(brand_row.get("total_impressions", 0)) if brand_row else 0
    brand_sos = float(brand_row.get("sos_pct", 0.0)) if brand_row else 0.0
    brand_sov = float(brand_row.get("sov_pct", 0.0)) if brand_row else 0.0
    active_creatives = int(brand_row.get("peak_creatives_per_month", 0)) if brand_row else 0

    verified_brand_assets = brand_audit["verified_assets"]
    total_brand_assets = brand_audit["total_assets"]
    brand_audit_cov = round(100.0 * verified_brand_assets / max(1, total_brand_assets), 2)
    portfolio_verified_assets = sum(int(v.get("verified_assets", 0) or 0) for v in live_audit.values())
    portfolio_total_assets = sum(int(v.get("total_assets", 0) or 0) for v in live_audit.values())
    portfolio_audit_cov = (
        round(100.0 * portfolio_verified_assets / max(1, portfolio_total_assets), 2)
        if portfolio_total_assets > 0
        else float(sos_market.get("audit_coverage_pct", 0.0) or 0.0)
    )

    brand_fatigued = [
        a
        for a in themes_market.get("fatigue_alerts", [])
        if (a.get("focal_brand_id") or a.get("brand_id")) == canon_brand and a.get("is_fatigued")
    ]
    brand_wearout_spend = round(
        sum(float(a.get("spend_usd", 0.0) or 0.0) / max(1, int(a.get("active_weeks", 1) or 1)) for a in brand_fatigued),
        2,
    )

    brand_queue = ops_brand.get("breakout_queue", [])
    top_vel_x = 0.0
    for v in brand_queue:
        thresh = max(0.05, float(v.get("alert_threshold") or 0.2136))
        mult = round(float(v.get("breakout_prob") or 0.0) / thresh, 1)
        if mult > top_vel_x:
            top_vel_x = mult

    as_of_date = str(ops.get("drift_report", {}).get("generated_at_utc") or "")[:10] or "Live Lakehouse"
    fatigue_summary = themes_market.get("fatigue_summary", {})

    mmm_champion_tier = str(mmm.get("champion_tier") or "tier2_ridge_adstock_hill")
    mmm_has_conversions = bool(mmm.get("has_conversions_panel", True))
    mmm_dataset_mode = str(mmm.get("dataset_mode") or "synthetic_dgp")
    mmm_active_channels = list(mmm.get("active_channels") or [])

    return {
        "status": "success",
        "has_conversions_panel": mmm_has_conversions,
        "dataset_mode": mmm_dataset_mode,
        "champion_tier": mmm_champion_tier,
        "active_channels": mmm_active_channels,
        "market_highlight": {
            "country_iso": country_iso,
            "country_name": country_name,
            "total_spend_usd": market_total_spend,
            "total_impressions": market_total_impr,
            "audit_coverage_pct": sos_market.get("audit_coverage_pct", 0.0),
            "brands": sos_market.get("brands", []),
        },
        "theme_summary": {
            "category_hhi": themes_market.get("category_hhi", 0.0),
            "hhi_concentration": themes_market.get("hhi_concentration", "Unknown"),
            "theme_count": len(themes_market.get("themes", [])),
            "fatigued_creative_count": int(
                fatigue_summary.get(
                    "total_fatigued_count",
                    sum(1 for a in themes_market.get("fatigue_alerts", []) if a.get("is_fatigued")),
                )
            ),
            "wearout_spend_at_risk_usd": float(fatigue_summary.get("total_weekly_spend_at_risk_usd", 0.0) or 0.0),
        },
        "mmm_highlight": {
            "brand_id": mmm.get("artifact_scope", {}).get("brand_id"),
            "country_iso": mmm.get("artifact_scope", {}).get("country_iso"),
            "champion_tier": mmm_champion_tier,
            "has_conversions_panel": mmm_has_conversions,
            "dataset_mode": mmm_dataset_mode,
            "active_channels": mmm_active_channels,
            "ladder_comparison": mmm.get("ladder_comparison", []),
            "is_proxy_outcome": mmm.get("is_proxy_outcome", False),
        },
        "velocity_highlight": {
            "total_scored_videos": ops.get("total_scored_videos", 0),
            "predicted_breakouts": ops.get("predicted_breakouts", 0),
            "drift_status": ops.get("drift_report", {}).get("overall_status", "unknown"),
            "mean_psi": ops.get("drift_report", {}).get("mean_psi", 0.0),
            "finops_spend_usd": ops.get("finops_summary", {}).get("total_estimated_cost_usd", 0.0),
            "golden_eval_cases": ops.get("vision_eval", {}).get("total_cases", 0),
        },
        "brand_highlight": {
            "brand_id": canon_brand,
            "country_iso": country_iso,
            "country_name": country_name,
            "spend_usd": round(brand_spend, 2),
            "impressions": brand_impr,
            "market_total_spend_usd": round(market_total_spend, 2),
            "market_total_impressions": market_total_impr,
            "sos_pct": brand_sos,
            "sov_pct": brand_sov,
            "efficiency_gap_pp": round(brand_sov - brand_sos, 2),
            "active_creatives": active_creatives,
            "verified_brand_assets": verified_brand_assets,
            "total_brand_assets": total_brand_assets,
            "brand_audit_coverage_pct": brand_audit_cov,
            "portfolio_verified_assets": portfolio_verified_assets,
            "portfolio_total_assets": portfolio_total_assets,
            "portfolio_audit_coverage_pct": portfolio_audit_cov,
            "fatigued_count": len(brand_fatigued),
            "wearout_spend_at_risk_usd": brand_wearout_spend,
            "youtube_breakouts_count": int(ops_brand.get("predicted_breakouts", 0) or 0),
            "top_breakout_velocity_x": top_vel_x,
            "as_of_date": as_of_date,
        },
        "date_window": sos_market.get("date_window"),
    }


def resolve_creative_media_bytes(asset_id: str) -> tuple[bytes, str]:
    """Resolves media bytes safely from lakehouse storage or renders a deterministic SVG/PNG preview card."""
    lakehouse = get_lakehouse_root()
    assets_df = read_parquet_table(lakehouse / "silver" / "dim_creative_asset", table_name="dim_creative_asset")
    if assets_df.empty or "asset_id" not in assets_df.columns:
        raise FileNotFoundError(f"Asset {asset_id!r} not found in lakehouse.")

    match = assets_df[assets_df["asset_id"] == asset_id]
    if match.empty:
        raise FileNotFoundError(f"Asset {asset_id!r} not found in lakehouse.")

    row = match.iloc[0]
    media_uri = str(row.get("media_uri") or "")
    local_candidate: Path | None = None
    if media_uri.startswith("file://"):
        local_candidate = Path(media_uri[7:])
    elif "://" not in media_uri and media_uri:
        p = Path(media_uri)
        local_candidate = p if p.is_absolute() else (lakehouse / p)

    # Strict path traversal quarantine inside configured lakehouse or staged media root
    if local_candidate is not None and local_candidate.exists() and local_candidate.is_file():
        resolved = local_candidate.resolve()
        allowed_roots = [lakehouse.resolve(), Path.cwd().resolve()]
        if any(resolved.is_relative_to(root) for root in allowed_roots):
            ext = resolved.suffix.lower()
            mime = {
                ".png": "image/png",
                ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg",
                ".webp": "image/webp",
                ".mp4": "video/mp4",
            }.get(ext, "application/octet-stream")
            return resolved.read_bytes(), mime

    # Synthetic CDN / un-downloaded creative fallback: render clean informative PNG preview card
    brand = str(row.get("brand_id_raw") or "Unknown")
    mtype = str(row.get("media_type") or "image").upper()
    ar = str(row.get("aspect_ratio") or "4:5")
    source = str(row.get("source_connector") or "synthetic")
    palette = {
        "BMW": (22, 88, 168),
        "Mercedes-Benz": (46, 56, 72),
        "Audi": (153, 27, 45),
        "Porsche": (132, 98, 28),
    }.get(brand, (51, 65, 85))

    w, h = (480, 270) if ar == "16:9" else ((360, 450) if ar == "4:5" else ((320, 568) if ar == "9:16" else (400, 400)))
    img = Image.new("RGB", (w, h), color=palette)
    draw = ImageDraw.Draw(img)
    draw.rectangle([14, 14, w - 14, h - 14], outline=(226, 232, 240), width=2)
    lines = [
        f"BRAND: {brand}",
        f"TYPE: {mtype}  |  RATIO: {ar}",
        f"SOURCE: {source}",
        f"ASSET: {asset_id[:16]}...",
        f"PHASH: {row.get('phash') or 'n/a'}",
    ]
    y_cursor = 36
    for idx, line in enumerate(lines):
        draw.text((28, y_cursor + idx * 28), line, fill=(248, 250, 252))
    buf = BytesIO()
    img.save(buf, format="PNG")
    # Also ensure non-empty math sanity in bytes
    if not math.isfinite(float(w)):
        raise RuntimeError("Invalid image dimensions")
    return buf.getvalue(), "image/png"
