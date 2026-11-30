"""Unit tests for Dual-Mode Portal Copilot isolation, routing, and regional fallbacks."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Any

import httpx
import pytest

import backend.main as backend_main
from backend.main import app
from brand_analytics_app.agent import data_analyst_agent
from brand_analytics_app.portal_agent import PORTAL_COPILOT_TOOLS, portal_copilot_agent
from brand_analytics_app.tools.federated_intel import (
    get_portal_overview,
    run_mmm_what_if_simulation,
)

_PARENT_LAKEHOUSE = Path(__file__).resolve().parents[3] / "data" / "eu_auto_lakehouse"
_REPO_LAKEHOUSE = Path(__file__).resolve().parents[2] / "data" / "eu_auto_lakehouse"
WORKSPACE_LAKEHOUSE = _REPO_LAKEHOUSE if _REPO_LAKEHOUSE.exists() else _PARENT_LAKEHOUSE


def test_portal_copilot_physically_excludes_standalone_discovery_and_vision_tools() -> None:
    portal_tool_names = {getattr(t, "__name__", str(t)) for t in portal_copilot_agent.tools}
    expected_names = {getattr(t, "__name__", str(t)) for t in PORTAL_COPILOT_TOOLS}

    assert portal_tool_names == expected_names
    assert portal_tool_names == {
        "query_federated_sos_sov",
        "get_creative_themes_and_fatigue",
        "inspect_creative_evidence",
        "apply_creative_human_override",
        "run_mmm_what_if_simulation",
        "get_velocity_breakout_alerts_and_ops",
    }

    standalone_tool_names = {getattr(t, "__name__", getattr(t, "name", str(t))) for t in data_analyst_agent.tools}
    for forbidden in (
        "BrandIdentityFinderAgent",
        "execute_bq_query",
        "verify_creatives_multimodal",
        "check_brand_feasibility",
        "get_feasibility_thresholds",
        "calculate_brand_metrics",
        "export_report",
        "sandboxed_python_interpreter",
    ):
        assert forbidden not in portal_tool_names
        assert forbidden in standalone_tool_names


@pytest.mark.asyncio
async def test_query_stream_dual_mode_routing_and_session_isolation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    standalone_calls: list[dict[str, Any]] = []
    portal_calls: list[dict[str, Any]] = []

    async def mock_standalone_stream(**kwargs: Any) -> AsyncGenerator[dict[str, Any], None]:
        standalone_calls.append(kwargs)
        yield {"content": {"parts": [{"text": "Standalone reply"}]}}

    async def mock_portal_stream(**kwargs: Any) -> AsyncGenerator[dict[str, Any], None]:
        portal_calls.append(kwargs)
        yield {"content": {"parts": [{"text": "Portal lakehouse reply"}]}}

    monkeypatch.setattr(backend_main.agent_runtime, "async_stream_query", mock_standalone_stream)
    monkeypatch.setattr(backend_main.portal_agent_runtime, "async_stream_query", mock_portal_stream)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Standalone request (portal_context=None) routes to agent_runtime with unchanged session_id
        resp_std = await client.post(
            "/query/stream",
            json={"message": "Analyze BMW Germany", "session_id": "cli-sess-1"},
        )
        assert resp_std.status_code == 200
        assert len(standalone_calls) == 1
        assert len(portal_calls) == 0
        assert standalone_calls[0]["session_id"] == "cli-sess-1"
        assert standalone_calls[0]["message"] == "Analyze BMW Germany"

        # 2. Spoofed portal_ctx__ session prefix in standalone mode is rejected with HTTP 400
        resp_spoof = await client.post(
            "/query/stream",
            json={"message": "Spoof attempt", "session_id": "portal_ctx__hijack"},
        )
        assert resp_spoof.status_code == 400
        assert len(standalone_calls) == 1
        assert len(portal_calls) == 0

        # 3. Portal request with portal_context routes to portal_agent_runtime with prefixed session & context
        resp_portal = await client.post(
            "/query/stream",
            json={
                "message": "Summarize top fatigued themes",
                "session_id": "portal-abc123",
                "portal_context": {
                    "my_brand_id": "Porsche",
                    "country": "France",
                    "start_month": "2026-01",
                    "end_month": "2026-12",
                    "active_route": "/themes",
                },
            },
        )
        assert resp_portal.status_code == 200
        assert len(standalone_calls) == 1
        assert len(portal_calls) == 1
        assert portal_calls[0]["session_id"] == "portal_ctx__portal-abc123"
        assert "[Active Portal Context: 1st-Party Brand=Porsche, Market=France, Date Window=2026-01..2026-12, Active Tab=/themes]" in portal_calls[0]["message"]
        assert portal_calls[0]["message"].endswith("Summarize top fatigued themes")


def test_mmm_regional_fallback_preserves_brand_and_overview_scopes_by_brand_market(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert WORKSPACE_LAKEHOUSE.exists()
    monkeypatch.setenv("INTEL_LAKEHOUSE_DIR", str(WORKSPACE_LAKEHOUSE))
    eu_vel = WORKSPACE_LAKEHOUSE / "gold" / "velocity_artifacts"
    if eu_vel.exists():
        monkeypatch.setenv("VELOCITY_GOLD_DIR", str(eu_vel))

    mmm = run_mmm_what_if_simulation(brand_id="Porsche", country="France", optimize=False)
    assert mmm["status"] == "success"
    assert mmm["requested_scope"] == {"brand_id": "Porsche", "country_iso": "FR"}
    assert mmm["artifact_scope"]["brand_id"] == "Porsche"
    assert mmm["artifact_scope"]["country_iso"] == "DE"
    assert mmm["artifact_scope"]["used_fallback_scope"] is True

    ov = get_portal_overview(
        country="France",
        brand_id="Porsche",
        start_month="2026-01",
        end_month="2026-12",
    )
    assert ov["status"] == "success"
    assert ov["market_highlight"]["country_iso"] == "FR"
    assert ov["market_highlight"]["country_name"] == "France"
    assert ov["brand_highlight"]["brand_id"] == "Porsche"
    assert ov["brand_highlight"]["country_iso"] == "FR"
    assert ov["brand_highlight"]["sos_pct"] > 0.0
    assert ov["date_window"]["month_count"] == 12
    assert "theme_summary" in ov
    assert "velocity_highlight" in ov

    # Verify K=2 co-mention asset ("BMW,Audi") is attributed cleanly across all 4 brands without omission
    total_brand_fatigued = 0
    for brand in ("BMW", "Mercedes-Benz", "Audi", "Porsche"):
        b_ov = get_portal_overview(country="Germany", brand_id=brand)
        total_brand_fatigued += b_ov["brand_highlight"]["fatigued_count"]
    de_all_ov = get_portal_overview(country="Germany", brand_id="BMW")
    assert total_brand_fatigued == de_all_ov["theme_summary"]["fatigued_creative_count"]
    assert de_all_ov["brand_highlight"]["verified_brand_assets"] >= 13
