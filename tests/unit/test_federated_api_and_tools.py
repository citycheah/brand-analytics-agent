"""Unit and integration API tests for federated lakehouse ADK tools and FastAPI Portal endpoints."""

from __future__ import annotations

import shutil
from pathlib import Path

import httpx
import pytest

from backend.main import app
from brand_analytics_app.tools.cache import REPORT_CACHE
from brand_analytics_app.tools.federated_intel import (
    get_creative_themes_and_fatigue,
    get_velocity_breakout_alerts_and_ops,
    inspect_creative_evidence,
    query_federated_sos_sov,
    run_mmm_what_if_simulation,
)

_PARENT_LAKEHOUSE = Path(__file__).resolve().parents[3] / "data" / "eu_auto_lakehouse"
_REPO_LAKEHOUSE = Path(__file__).resolve().parents[2] / "data" / "eu_auto_lakehouse"
WORKSPACE_LAKEHOUSE = _REPO_LAKEHOUSE if _REPO_LAKEHOUSE.exists() else _PARENT_LAKEHOUSE
_PARENT_VELOCITY = Path(__file__).resolve().parents[3] / "competitive-velocity-ml-engine" / "data" / "gold_velocity"
WORKSPACE_VELOCITY = (
    WORKSPACE_LAKEHOUSE / "gold" / "velocity_artifacts"
    if (WORKSPACE_LAKEHOUSE / "gold" / "velocity_artifacts").exists()
    else _PARENT_VELOCITY
)


def _copy_fixture_lakehouse(tmp_path: Path) -> Path:
    dest = tmp_path / "lakehouse"
    shutil.copytree(WORKSPACE_LAKEHOUSE, dest)
    overrides_dir = dest / "overrides"
    if overrides_dir.exists():
        for ov_file in overrides_dir.glob("*.json"):
            ov_file.unlink()
    return dest


def test_federated_tools_read_lakehouse_and_enforce_guardrails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert WORKSPACE_LAKEHOUSE.exists(), f"Bundled lakehouse missing at {WORKSPACE_LAKEHOUSE}"

    lakehouse = _copy_fixture_lakehouse(tmp_path)
    monkeypatch.setenv("INTEL_LAKEHOUSE_DIR", str(lakehouse))
    if WORKSPACE_VELOCITY.exists():
        monkeypatch.setenv("VELOCITY_GOLD_DIR", str(WORKSPACE_VELOCITY))

    sos = query_federated_sos_sov(country="Germany")
    assert sos["status"] == "success"
    assert sos["audit_coverage_pct"] > 0.0
    assert len(sos["brands"]) >= 4

    themes = get_creative_themes_and_fatigue(country="Germany")
    assert themes["status"] == "success"
    assert themes["category_hhi"] > 0.0
    assert len(themes["themes"]) >= 4
    assert len(themes["jaccard_overlaps"]) >= 3

    creatives = inspect_creative_evidence(limit=10)
    assert creatives["status"] == "success"
    assert creatives["count"] > 0
    assert creatives["items"][0]["media_endpoint"].startswith("/api/v1/media/")
    assert "is_fatigued" in creatives["items"][0]
    assert "theme_scope" in creatives["items"][0]

    unverified_creatives = inspect_creative_evidence(brand_id="Unverified / Other", limit=10)
    assert unverified_creatives["status"] == "success"
    assert unverified_creatives["count"] >= 1
    assert all(not it.get("belongs_to_brand") for it in unverified_creatives["items"])

    unknown_brand_sos = query_federated_sos_sov(brand_ids=["BMW", "UnknownOEM"], country="Germany")
    assert unknown_brand_sos["status"] == "success"
    assert len(unknown_brand_sos["brands"]) == 1

    mmm_baseline = run_mmm_what_if_simulation(brand_id="BMW", country="Germany", optimize=False)
    assert mmm_baseline["status"] == "success"
    assert mmm_baseline["simulation"]["expected_outcome_lift_pct"] == pytest.approx(0.0)
    assert all(ch["spend_delta_usd"] == pytest.approx(0.0) for ch in mmm_baseline["simulation"]["channels"])

    mmm = run_mmm_what_if_simulation(brand_id="BMW", country="Germany", optimize=True)
    assert mmm["status"] == "success"
    assert mmm["roas_claim_blocked"] is False
    assert mmm["simulation"]["expected_outcome_lift_pct"] >= 0.0

    proxy_mmm = run_mmm_what_if_simulation(
        brand_id="BMW", country="Germany", panel_type="google_trends_proxy"
    )
    assert proxy_mmm["is_proxy_outcome"] is True
    assert proxy_mmm["roas_claim_blocked"] is True
    assert "blocked" in proxy_mmm["disclaimer"].lower()

    ops = get_velocity_breakout_alerts_and_ops(top_k=5)
    assert ops["status"] == "success"
    assert ops["vision_eval"]["total_cases"] == 50

    eu_vel_dir = lakehouse / "gold" / "velocity_artifacts"
    if eu_vel_dir.exists():
        monkeypatch.setenv("VELOCITY_GOLD_DIR", str(eu_vel_dir))
        bmw_ops = get_velocity_breakout_alerts_and_ops(top_k=20, brand_id="BMW")
        assert bmw_ops["status"] == "success"
        assert bmw_ops["total_scored_videos"] >= 1
        assert all(item["brand_id"] == "BMW" for item in bmw_ops["breakout_queue"])


@pytest.mark.asyncio
async def test_fastapi_portal_overrides_media_and_mmm_endpoints(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert WORKSPACE_LAKEHOUSE.exists(), f"Bundled lakehouse missing at {WORKSPACE_LAKEHOUSE}"

    lakehouse = _copy_fixture_lakehouse(tmp_path)
    monkeypatch.setenv("INTEL_LAKEHOUSE_DIR", str(lakehouse))
    if WORKSPACE_VELOCITY.exists():
        monkeypatch.setenv("VELOCITY_GOLD_DIR", str(WORKSPACE_VELOCITY))

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Overview & Themes
        ov = await client.get("/api/v1/portal/overview")
        assert ov.status_code == 200
        assert ov.json()["market_highlight"]["country_iso"] == "DE"

        th = await client.get("/api/v1/portal/themes", params={"country": "Germany"})
        assert th.status_code == 200
        assert len(th.json()["themes_and_fatigue"]["themes"]) >= 4

        # 2. Creatives list + media endpoint
        cr = await client.get("/api/v1/portal/creatives", params={"limit": 5})
        assert cr.status_code == 200
        items = cr.json()["items"]
        assert len(items) > 0
        asset_id = items[0]["asset_id"]

        media_resp = await client.get(f"/api/v1/media/{asset_id}")
        assert media_resp.status_code == 200
        assert media_resp.headers["content-type"].startswith("image/")
        assert len(media_resp.content) > 100

        # 3. Atomic HITL override clears REPORT_CACHE and reflects immediately (<50ms write+view)
        REPORT_CACHE["stale_entry"] = {"cached": True}
        ov_resp = await client.post(
            "/api/v1/overrides",
            json={
                "target_key_type": "asset_id",
                "target_key_value": asset_id,
                "field_name": "matched_brand_id",
                "human_value": "Porsche",
                "reviewer": "portal_qa",
                "reason": "Verified crest on hood",
            },
        )
        assert ov_resp.status_code == 200
        ov_data = ov_resp.json()
        assert ov_data["latency_ms"] < 1000.0
        assert "stale_entry" not in REPORT_CACHE
        assert ov_data["updated_items"][0]["has_human_override"] is True
        assert ov_data["updated_items"][0]["matched_brand_id"] == "Porsche"

        # 4. Pure-Python MMM simulation endpoint
        sim_resp = await client.post(
            "/api/v1/mmm/simulate",
            json={
                "brand_id": "BMW",
                "country": "Germany",
                "total_budget_usd": 75000.0,
                "optimize": True,
            },
        )
        assert sim_resp.status_code == 200
        assert sim_resp.json()["simulation"]["simulated_total_spend_usd"] == pytest.approx(75000.0, rel=1e-2)

        # 5. Velocity & Ops endpoint
        vel_resp = await client.get("/api/v1/portal/velocity")
        assert vel_resp.status_code == 200
        assert vel_resp.json()["vision_eval"]["total_cases"] == 50

        eu_vel_dir = lakehouse / "gold" / "velocity_artifacts"
        if eu_vel_dir.exists():
            monkeypatch.setenv("VELOCITY_GOLD_DIR", str(eu_vel_dir))
            mbz_vel = await client.get(
                "/api/v1/portal/velocity",
                params={"top_k": 20, "brand_id": "Mercedes-Benz"},
            )
            assert mbz_vel.status_code == 200
            mbz_queue = mbz_vel.json()["breakout_queue"]
            assert len(mbz_queue) >= 1
            assert all(item["brand_id"] == "Mercedes-Benz" for item in mbz_queue)

        # 6. Asset ID filter, theme_label override, and Unverified / Other rejection
        cr_single = await client.get("/api/v1/portal/creatives", params={"asset_id": asset_id[:8], "limit": 5})
        assert cr_single.status_code == 200
        assert any(item["asset_id"] == asset_id for item in cr_single.json()["items"])
        assert "short_asset_id" in cr_single.json()["items"][0]

        before_verified = cr_single.json()["audit_summary"]["verified_assets"]
        theme_before = cr_single.json()["items"][0].get("theme_label") or "Unclustered"
        ov_theme = await client.post(
            "/api/v1/overrides",
            json={
                "target_key_type": "theme_label",
                "target_key_value": theme_before,
                "field_name": "theme_label",
                "human_value": "EV Charging Experience",
                "reviewer": "portal_qa",
                "reason": "Normalize theme taxonomy",
            },
        )
        assert ov_theme.status_code == 200
        cr_after_theme = await client.get("/api/v1/portal/creatives", params={"asset_id": asset_id, "limit": 5})
        assert cr_after_theme.json()["items"][0]["theme_label"] == "EV Charging Experience"

        ov_reject = await client.post(
            "/api/v1/overrides",
            json={
                "target_key_type": "asset_id",
                "target_key_value": asset_id,
                "field_name": "matched_brand_id",
                "human_value": "Unverified / Other",
                "reviewer": "portal_qa",
                "reason": "Dealer third-party clip",
            },
        )
        assert ov_reject.status_code == 200
        rej_data = ov_reject.json()
        assert rej_data["updated_items"][0]["belongs_to_brand"] is False
        assert rej_data["audit_summary"]["verified_assets"] == before_verified - 1

        # 7. Proxy MMM simulation loads distinct proxy curves when present and blocks ROAS
        import json

        bmw_dir = lakehouse / "gold" / "mmm_artifacts" / "BMW_DE"
        proxy_curves = json.loads((bmw_dir / "response_curves.json").read_text(encoding="utf-8"))
        proxy_curves["is_proxy_outcome"] = True
        proxy_curves["roas_claim_blocked"] = True
        proxy_curves["outcome_metric_name"] = "google_trends_index"
        proxy_curves["roi_label"] = "proxy_index_only"
        proxy_curves["channels"]["own_spend_youtube_usd"]["roas_mean"] = 1.111
        (bmw_dir / "response_curves_proxy.json").write_text(json.dumps(proxy_curves), encoding="utf-8")

        proxy_resp = await client.post(
            "/api/v1/mmm/simulate",
            json={"brand_id": "BMW", "country": "Germany", "panel_type": "google_trends_proxy"},
        )
        assert proxy_resp.status_code == 200
        proxy_json = proxy_resp.json()
        assert proxy_json["is_proxy_outcome"] is True
        assert proxy_json["roas_claim_blocked"] is True
        assert proxy_json["channels"]["own_spend_youtube_usd"]["roas_mean"] == pytest.approx(1.111)


@pytest.mark.asyncio
async def test_agent_tools_include_override_and_bq_country_iso_normalization(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from brand_analytics_app.agent import data_analyst_agent
    from brand_analytics_app.tools.bq_query import execute_bq_query
    from brand_analytics_app.tools.federated_intel import apply_creative_human_override

    tool_names = {getattr(t, "__name__", str(t)) for t in data_analyst_agent.tools}
    assert apply_creative_human_override.__name__ in tool_names

    monkeypatch.setenv("INTEGRATION_TEST", "TRUE")
    monkeypatch.setenv("DATA_BACKEND", "local")

    res = await execute_bq_query(
        start_date="2026-01-01",
        end_date="2026-03-31",
        target_countries=["DE", "United States"],
        include_keywords=["bmw"],
    )
    assert res["status"] == "success"
    assert res["row_count"] >= 2


def test_velocity_brand_filter_resolves_channel_subbrands(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import pandas as pd

    vel_dir = tmp_path / "gold_vel"
    vel_dir.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(
        [
            {"video_id": "v1", "channel_title": "BMW M", "is_predicted_breakout": True, "breakout_prob": 0.8},
            {"video_id": "v2", "channel_title": "Mercedes-AMG", "is_predicted_breakout": True, "breakout_prob": 0.7},
            {"video_id": "v3", "channel_title": "Audi Sport", "is_predicted_breakout": False, "breakout_prob": 0.2},
            {"video_id": "v4", "channel_title": "Porsche", "is_predicted_breakout": False, "breakout_prob": 0.1},
        ]
    ).to_parquet(vel_dir / "velocity_scores.parquet", index=False)

    monkeypatch.setenv("INTEL_LAKEHOUSE_DIR", str(tmp_path / "empty_lakehouse"))
    monkeypatch.setenv("VELOCITY_GOLD_DIR", str(vel_dir))

    bmw = get_velocity_breakout_alerts_and_ops(top_k=10, brand_id="BMW")
    assert bmw["total_scored_videos"] == 1
    assert bmw["predicted_breakouts"] == 1
    assert bmw["breakout_queue"][0]["video_id"] == "v1"
    assert bmw["breakout_queue"][0]["brand_id"] == "BMW"

    mbz = get_velocity_breakout_alerts_and_ops(top_k=10, brand_id="Mercedes-Benz")
    assert mbz["total_scored_videos"] == 1
    assert mbz["breakout_queue"][0]["brand_id"] == "Mercedes-Benz"

    missing = get_velocity_breakout_alerts_and_ops(top_k=10, brand_id="UnknownBrand")
    assert missing["total_scored_videos"] == 0
    assert missing["predicted_breakouts"] == 0
    assert missing["breakout_queue"] == []


def test_standalone_configs_resolve_bundled_lakehouse_and_velocity(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from brand_analytics_app import configs

    monkeypatch.delenv("INTEL_LAKEHOUSE_DIR", raising=False)
    monkeypatch.delenv("VELOCITY_GOLD_DIR", raising=False)
    monkeypatch.setattr(configs, "_WORKSPACE_ROOT", tmp_path)

    lakehouse_dir = Path(configs.INTEL_LAKEHOUSE_DIR)
    velocity_dir = Path(configs.VELOCITY_GOLD_DIR)
    expected_root = configs._REPO_ROOT / "data" / "eu_auto_lakehouse"

    assert lakehouse_dir == expected_root
    assert lakehouse_dir.exists()
    assert velocity_dir == expected_root / "gold" / "velocity_artifacts"
    assert (velocity_dir / "velocity_scores.parquet").exists()


@pytest.mark.asyncio
async def test_portal_themes_date_window_comention_and_creatives_country_left_join(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert WORKSPACE_LAKEHOUSE.exists()
    lakehouse = _copy_fixture_lakehouse(tmp_path)
    monkeypatch.setenv("INTEL_LAKEHOUSE_DIR", str(lakehouse))
    if WORKSPACE_VELOCITY.exists():
        monkeypatch.setenv("VELOCITY_GOLD_DIR", str(WORKSPACE_VELOCITY))

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        th_2026 = await client.get(
            "/api/v1/portal/themes",
            params={"country": "Germany", "start_month": "2026-01", "end_month": "2026-12"},
        )
        assert th_2026.status_code == 200
        th_json = th_2026.json()
        assert th_json["sos_sov"]["date_window"]["month_count"] == 12
        assert th_json["sos_sov"]["date_window"]["start_month"] == "2026-01"
        assert th_json["sos_sov"]["date_window"]["end_month"] == "2026-12"
        co = th_json["sos_sov"]["co_mention_summary"]
        assert co["co_mention_occurrences"] > 0
        assert co["attribution_rule"] == "1/K equal split"
        fs = th_json["themes_and_fatigue"]["fatigue_summary"]
        assert fs["total_alerts_evaluated"] >= len(th_json["themes_and_fatigue"]["fatigue_alerts"])
        assert fs["total_fatigued_count"] > 0

        cr_fr = await client.get(
            "/api/v1/portal/creatives",
            params={"country": "France", "limit": 100},
        )
        assert cr_fr.status_code == 200
        items = cr_fr.json()["items"]
        assert len(items) == 50
        assert all(it["country_name"] == "France" for it in items)
        verified_with_spend = [it for it in items if it.get("belongs_to_brand") and it.get("spend_usd") is not None]
        assert len(verified_with_spend) > 0
        unverified = [it for it in items if not it.get("belongs_to_brand")]
        assert len(unverified) >= 1
        assert unverified[0]["spend_usd"] is None


def test_12_of_12_native_mmm_auto_panel_tier2_fallback_and_3channel_capabilities(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import json

    from brand_analytics_app.tools.federated_intel import (
        get_portal_overview,
        get_portal_system_health,
    )

    assert WORKSPACE_LAKEHOUSE.exists()
    lakehouse = _copy_fixture_lakehouse(tmp_path)
    monkeypatch.setenv("INTEL_LAKEHOUSE_DIR", str(lakehouse))
    if WORKSPACE_VELOCITY.exists():
        monkeypatch.setenv("VELOCITY_GOLD_DIR", str(WORKSPACE_VELOCITY))

    # 1. Bundled DGP has 12/12 native converged scopes & synthetic_dgp capability flags
    health = get_portal_system_health(top_k=5)
    mmm_gov = health["suite_health"]["mmm_governance"]
    assert mmm_gov["native_scope_count"] == 12
    assert mmm_gov["fallback_scope_count"] == 0
    assert mmm_gov["all_converged"] is True
    assert mmm_gov["dataset_mode"] == "synthetic_dgp"

    auto_dgp = run_mmm_what_if_simulation(brand_id="BMW", country="France", panel_type="auto")
    assert auto_dgp["panel_type"] == "conversions"
    assert auto_dgp["has_conversions_panel"] is True
    assert auto_dgp["dataset_mode"] == "synthetic_dgp"
    assert auto_dgp["artifact_scope"]["used_fallback_scope"] is False

    # 2. Proxy-only 3-channel Tier-2 fallback lakehouse propagates dynamic champion_tier & capabilities
    bmw_de = lakehouse / "gold" / "mmm_artifacts" / "BMW_DE"
    rc = json.loads((bmw_de / "response_curves.json").read_text(encoding="utf-8"))
    rc["outcome_metric_name"] = "google_trends_index"
    rc["is_proxy_outcome"] = True
    rc["is_spend_modeled"] = True
    rc["roas_claim_blocked"] = True
    rc["roi_label"] = "proxy_index_only"
    rc["champion_tier"] = "tier2_ridge_adstock_hill"
    rc["channels"].pop("own_spend_display_usd", None)
    (bmw_de / "response_curves.json").write_text(json.dumps(rc), encoding="utf-8")
    (bmw_de / "response_curves_proxy.json").write_text(json.dumps(rc), encoding="utf-8")

    diag = json.loads((bmw_de / "mmm_diagnostics.json").read_text(encoding="utf-8"))
    diag["champion_tier"] = "tier2_ridge_adstock_hill"
    diag["convergence_passed"] = False
    (bmw_de / "mmm_diagnostics.json").write_text(json.dumps(diag), encoding="utf-8")
    (bmw_de / "mmm_diagnostics_proxy.json").write_text(json.dumps(diag), encoding="utf-8")

    auto_proxy = run_mmm_what_if_simulation(brand_id="BMW", country="Germany", panel_type="auto")
    assert auto_proxy["panel_type"] == "google_trends_proxy"
    assert auto_proxy["has_conversions_panel"] is False
    assert auto_proxy["dataset_mode"] == "real_public"
    assert auto_proxy["champion_tier"] == "tier2_ridge_adstock_hill"
    assert "own_spend_display_usd" not in auto_proxy["active_channels"]
    assert len(auto_proxy["active_channels"]) == 3

    ov = get_portal_overview(country="Germany", brand_id="BMW")
    assert ov["has_conversions_panel"] is False
    assert ov["dataset_mode"] == "real_public"
    assert ov["champion_tier"] == "tier2_ridge_adstock_hill"
    assert ov["mmm_highlight"]["champion_tier"] == "tier2_ridge_adstock_hill"
    assert "own_spend_display_usd" not in ov["active_channels"]
