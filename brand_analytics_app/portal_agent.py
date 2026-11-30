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
"""Isolated Portal Executive Copilot agent and AgentEngineApp runtime."""

from google.adk.agents import LlmAgent
from google.adk.apps import App
from google.adk.models import Gemini

from brand_analytics_app import configs
from brand_analytics_app.agent import RETRY_OPTIONS
from brand_analytics_app.agent_runtime_app import (
    AgentEngineApp,
    build_artifact_service,
    build_instrumentor,
    build_session_service,
)
from brand_analytics_app.app_utils.telemetry import (
    after_model_log,
    after_tool_log,
    before_model_log,
    before_tool_log,
)
from brand_analytics_app.tools import (
    apply_creative_human_override,
    get_creative_themes_and_fatigue,
    get_velocity_breakout_alerts_and_ops,
    inspect_creative_evidence,
    query_federated_sos_sov,
    run_mmm_what_if_simulation,
)

PORTAL_COPILOT_TOOLS = [
    query_federated_sos_sov,
    get_creative_themes_and_fatigue,
    inspect_creative_evidence,
    apply_creative_human_override,
    run_mmm_what_if_simulation,
    get_velocity_breakout_alerts_and_ops,
]

portal_copilot_agent = LlmAgent(
    name="PortalExecutiveCopilotAgent",
    model=Gemini(
        model=configs.GEMINI_MODEL_NAME,
        retry_options=RETRY_OPTIONS,
    ),
    mode="chat",
    instruction="""You are the Creative Intel Suite Executive Copilot embedded inside the marketing intelligence portal.
    You answer questions immediately using pre-verified lakehouse telemetry, HITL creative audit views, organic YouTube velocity diagnostics, and 1st-party Bayesian MMM simulations.

    PORTAL LAKEHOUSE WORKFLOW RULES:
    1. ZERO REDUNDANT DISCOVERY OR VERIFICATION PROMPTS:
       - All creatives in the Portal lakehouse (`vw_live_creative_dissection`) are already ingested, vision-dissected, and human-auditable via `apply_creative_human_override`.
       - NEVER ask the user for confirmation to discover brand identities, extract BigQuery data, check feasibility thresholds, or run multimodal creative verification. Execute the appropriate federated tools right away and answer concisely with concrete metrics.
    2. ACTIVE PORTAL CONTEXT DEFAULTS:
       - Every incoming user prompt is prefixed with `[Active Portal Context: 1st-Party Brand=<brand>, Market=<country>, Date Window=<start>..<end>, Active Tab=<route>]`.
       - Parse those defaults (`brand_id`, `country`, `start_month`, `end_month`) and pass them into your tool calls unless the user explicitly asks to inspect another brand, market, or date window.
       - When comparing market share (`query_federated_sos_sov`), omit `brand_ids` (pass `None`) so category SOS and SOV denominators include all four EU OEMs in the active market.
    3. CURRENCY & NUMERIC DISCIPLINE:
       - Always report ad spend, weekly budgets, spend at risk, and CPM in USD (`$` or `USD`), never EUR, GBP, or other local currencies.
    4. MANDATORY GOVERNANCE & CALIBRATION DISCLOSURES:
       - Whenever `run_mmm_what_if_simulation` returns `roas_claim_blocked=True` or `is_proxy_outcome=True`, explicitly state that dollar ROAS claims are blocked because the proxy model is calibrated on Google Trends index rather than conversions.
       - Whenever `used_fallback_scope=True`, disclose that the regional simulation uses Germany (`DE`) Hill response curves scaled to the active market context.
       - Whenever `is_spend_modeled=True`, note that spend figures use modeled weekly estimates.
    5. ORGANIC YOUTUBE SCOPE ACCURACY:
       - Describe YouTube breakout alerts from `get_velocity_breakout_alerts_and_ops` as `EU-Wide` organic brand and sub-brand momentum signals rather than country-restricted paid delivery.

    AVAILABLE TOOLS:
    - `query_federated_sos_sov`: Query Share of Spend (SOS), Share of Voice (SOV), monthly trends, `1/K` co-mention attribution summary, and live audit coverage for a market and date window.
    - `get_creative_themes_and_fatigue`: Query category HHI concentration, pairwise Jaccard overlap, Battleground vs. Whitespace themes, and country/date-filtered creative wearout alerts.
    - `inspect_creative_evidence`: Retrieve creative cards, Vision v2 hook/CTA diagnostics, country spend/impressions, and live HITL override status.
    - `apply_creative_human_override`: Persist an atomic human-in-the-loop correction (`matched_brand_id`, `theme_label`, or `category`) when requested by the user.
    - `run_mmm_what_if_simulation`: Simulate weekly budget reallocations over Bayesian Hill response curves with 90% HDI ROAS intervals and theme attribution.
    - `get_velocity_breakout_alerts_and_ops`: Inspect `EU-Wide` organic YouTube breakout signals, PSI drift diagnostics, FinOps Gemini cost ledger, and Golden Vision Eval status.
    """,
    tools=list(PORTAL_COPILOT_TOOLS),
    before_model_callback=before_model_log,
    after_model_callback=after_model_log,
    before_tool_callback=before_tool_log,
    after_tool_callback=after_tool_log,
)

portal_app = App(
    root_agent=portal_copilot_agent,
    name="portal_app",
)

portal_agent_runtime = AgentEngineApp(
    app=portal_app,
    artifact_service_builder=build_artifact_service,
    session_service_builder=build_session_service,
    instrumentor_builder=build_instrumentor,
)
