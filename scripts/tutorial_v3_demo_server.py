"""Isolated local Demo FastAPI + Supabase Auth JWKS server for Tutorial V3 recording.

Zero external AI calls, zero Gemini quota consumption, zero PostgreSQL / Supabase writes.
Uses FastAPI dependency overrides on `InMemoryProjectStore` plus an ephemeral RSA-2048
JWKS auth stub generated exclusively in memory during recording.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
from typing import Dict, List, Optional, Sequence, Tuple
import uuid

from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import APIRouter, HTTPException, Request, Response, status
import jwt
from jwt.algorithms import RSAAlgorithm
import uvicorn

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.api.routes import (  # noqa: E402
    get_cloud_store,
    get_feedback_decomposer_override,
    get_feedback_revision_planner_override,
)
from app.core.config import Settings, get_settings  # noqa: E402
from app.intelligence.extraction import (  # noqa: E402
    LLMExtractedRequirement,
    LLMExtractionOutput,
    LLMVagueTermSignal,
)
import app.services.analyzer as analyzer_mod  # noqa: E402
from app.main import create_app  # noqa: E402
from app.schemas.analysis import TokenUsageMetadata  # noqa: E402
from app.schemas.feedback import (  # noqa: E402
    LLMBriefSectionPatch,
    LLMDeliverableDeltaOp,
    LLMFeedbackDecompositionOutput,
    LLMFeedbackProposalCandidate,
    LLMFeedbackRevisionDeltaOutput,
    LLMRequirementDeltaOp,
    LLMSuggestedDecisionOp,
    SourceFeedbackResponseRecord,
)
from app.services.project_store import InMemoryProjectStore  # noqa: E402


DEMO_USER_ID = "11111111-1111-4111-8111-111111111111"
DEMO_USER_EMAIL = "demo.owner@briefready.invalid"
DEMO_USER_NAME = "Alex Morgan"


class EphemeralAuthStub:
    """In-memory RS256 JWKS + Supabase Auth /auth/v1/* stub (zero real credentials)."""

    def __init__(self, issuer_base: str) -> None:
        self.issuer = f"{issuer_base.rstrip('/')}/auth/v1"
        self.kid = "briefready-local-demo-key"
        self._private_key = rsa.generate_private_key(
            public_exponent=65537,
            key_size=2048,
        )
        public_jwk = json.loads(
            RSAAlgorithm.to_jwk(self._private_key.public_key())
        )
        public_jwk["kid"] = self.kid
        public_jwk["use"] = "sig"
        public_jwk["alg"] = "RS256"
        self.jwks = {"keys": [public_jwk]}

    def issue_token(self) -> str:
        now = datetime.now(timezone.utc)
        payload = {
            "sub": DEMO_USER_ID,
            "email": DEMO_USER_EMAIL,
            "aud": "authenticated",
            "role": "authenticated",
            "iss": self.issuer,
            "iat": int(now.timestamp()),
            "exp": int((now + timedelta(hours=4)).timestamp()),
            "user_metadata": {"display_name": DEMO_USER_NAME},
        }
        return jwt.encode(
            payload,
            self._private_key,
            algorithm="RS256",
            headers={"kid": self.kid},
        )

    def session_payload(self) -> dict:
        token = self.issue_token()
        return {
            "access_token": token,
            "token_type": "bearer",
            "expires_in": 14400,
            "refresh_token": "local-demo-refresh-token",
            "user": self.user_payload(),
        }

    def user_payload(self) -> dict:
        return {
            "id": DEMO_USER_ID,
            "aud": "authenticated",
            "role": "authenticated",
            "email": DEMO_USER_EMAIL,
            "user_metadata": {"display_name": DEMO_USER_NAME},
            "created_at": "2026-01-01T00:00:00Z",
        }


class DemoRequirementExtractor:
    """Deterministic local extractor returning evidence-grounded clinic scope."""

    def __init__(self, settings: Settings, quota_coordinator=None) -> None:
        self.settings = settings
        self.quota_coordinator = quota_coordinator

    def extract(
        self, original_request: str, optional_project_type: Optional[str] = None
    ) -> Tuple[LLMExtractionOutput, str, Optional[TokenUsageMetadata]]:
        req_text = original_request
        def exact(phrase: str) -> str:
            idx = req_text.find(phrase)
            return req_text[idx : idx + len(phrase)] if idx >= 0 else phrase

        extraction = LLMExtractionOutput(
            project_type="website",
            project_type_label="Physiotherapy Clinic Website",
            project_summary=(
                "Responsive website for Meridian Physiotherapy Clinic featuring a clinic services "
                "overview, mobile-friendly navigation, online appointment booking, online payments, "
                "and contact options under an urgent timeline."
            ),
            requirements=[
                LLMExtractedRequirement(
                    id="REQ-001",
                    title="Responsive Physiotherapy Clinic Website",
                    description="Deliver a responsive website tailored for Meridian Physiotherapy Clinic.",
                    category="deliverable",
                    classification_candidate="CONFIRMED",
                    evidence_quote=exact("responsive Physiotherapy Clinic Website"),
                    explanation="Explicitly named as the primary deliverable.",
                    priority="HIGH",
                ),
                LLMExtractedRequirement(
                    id="REQ-002",
                    title="Clinic Services Overview",
                    description="Display an overview page or section presenting the clinic's physiotherapy services.",
                    category="functional",
                    classification_candidate="CONFIRMED",
                    evidence_quote=exact("clinic services overview"),
                    explanation="Explicitly requested content section.",
                    priority="HIGH",
                ),
                LLMExtractedRequirement(
                    id="REQ-003",
                    title="Mobile-Friendly Navigation & Contact Options",
                    description="Provide mobile-friendly navigation alongside clear patient contact options.",
                    category="design",
                    classification_candidate="CONFIRMED",
                    evidence_quote=exact("mobile-friendly navigation"),
                    explanation="Explicit navigation and contact capability stated.",
                    priority="MEDIUM",
                ),
                LLMExtractedRequirement(
                    id="REQ-004",
                    title="Online Appointment Booking",
                    description="Support online appointment scheduling; patient workflow steps and staff management remain to be defined.",
                    category="functional",
                    classification_candidate="UNCLEAR",
                    evidence_quote=exact("online appointment booking"),
                    explanation="Requested capability without defined slot flow, patient details, or staff availability controls.",
                    priority="HIGH",
                ),
                LLMExtractedRequirement(
                    id="REQ-005",
                    title="Online Payments",
                    description="Enable online payment handling for appointments; gateway choice and merchant onboarding remain unresolved.",
                    category="technical",
                    classification_candidate="UNCLEAR",
                    evidence_quote=exact("online payments"),
                    explanation="Payment gateway, settlement model, and onboarding status are not yet specified.",
                    priority="HIGH",
                ),
                LLMExtractedRequirement(
                    id="REQ-006",
                    title="Urgent Launch",
                    description="Client requested an urgent ASAP launch; target milestone date still needs confirmation.",
                    category="deadline",
                    classification_candidate="CONFIRMED",
                    evidence_quote=exact("urgent launch ASAP"),
                    explanation="Stated schedule constraint captured from request.",
                    priority="MEDIUM",
                ),
            ],
            vague_term_signals=[
                LLMVagueTermSignal(
                    term="urgent launch ASAP",
                    evidence_quote=exact("urgent launch ASAP"),
                    needs_clarification=True,
                    reason="No concrete launch calendar date was supplied.",
                    suggested_clarification="Confirm target launch milestone date and phased release expectations.",
                )
            ],
            contradiction_candidates=[],
            draft_acceptance_criteria_suggestions=[
                "Verify mobile responsive breakpoints on iOS and Android viewports.",
                "Confirm booking confirmation notifications and contact form routing.",
            ],
            optional_ai_suggestions=[
                "Offer clinic accessibility metadata (wheelchair access & parking details) on the Contact page.",
            ],
        )
        usage = TokenUsageMetadata(
            usage_metadata_available=True,
            prompt_token_count=0,
            candidates_token_count=0,
            total_token_count=0,
        )
        return extraction, "local-deterministic-demo", usage


class DemoFeedbackDecomposer:
    """Deterministic Phase 2 feedback decomposer grounded verbatim in submitted comments."""

    def decompose(
        self,
        *,
        project_context: Dict[str, object],
        selected_responses: Sequence[SourceFeedbackResponseRecord],
    ) -> Tuple[LLMFeedbackDecompositionOutput, str, Optional[TokenUsageMetadata]]:
        if not selected_responses:
            return (
                LLMFeedbackDecompositionOutput(proposals=[]),
                "local-deterministic-demo",
                None,
            )
        resp = selected_responses[0]
        text = resp.comment

        decisions = project_context.get("decisions") or []
        payment_dec_id = None
        for dec in decisions:
            dtitle = str(dec.get("title") or "").lower()
            if "payment" in dtitle or "gateway" in dtitle:
                payment_dec_id = str(dec.get("id") or "")
                break

        def quote_or_fallback(sub: str) -> str:
            idx = text.find(sub)
            return text[idx : idx + len(sub)] if idx >= 0 else text[:80]

        proposals = [
            LLMFeedbackProposalCandidate(
                source_response_id=resp.id,
                verbatim_quote=quote_or_fallback(
                    "Patients should be able to view available slots, select an appointment, "
                    "enter their contact details, and receive booking confirmations. "
                    "Clinic staff should be able to manage appointment availability."
                ),
                proposal_type="modify_requirement",
                target_entity_id="REQ-004",
                proposed_title="Online Appointment Booking Workflow",
                proposed_description=(
                    "Patients can view available slots, select an appointment, enter contact details, "
                    "and receive booking confirmations. Clinic staff can manage appointment availability."
                ),
                rationale="Clarifies both the patient self-booking steps and staff schedule management.",
                impact_summary="Updates REQ-004 workflow while keeping operational scheduling rules unconfirmed.",
            ),
            LLMFeedbackProposalCandidate(
                source_response_id=resp.id,
                verbatim_quote=quote_or_fallback("We prefer Razorpay for online payments."),
                proposal_type="modify_requirement",
                target_entity_id="REQ-005",
                proposed_title="Integrate Razorpay as Payment Gateway",
                proposed_description=(
                    "Integrate Razorpay as the specific payment gateway for online payments."
                ),
                rationale="Client expressed a payment provider preference to evaluate and confirm.",
                impact_summary=(
                    f"Refines REQ-005 payment context (linked to {payment_dec_id or 'payment decision'}; edit recommended before confirming)."
                ),
            ),
            LLMFeedbackProposalCandidate(
                source_response_id=resp.id,
                verbatim_quote=quote_or_fallback(
                    "Please include these 5 website pages: Home, About, Services, Appointment Booking, and Contact."
                ),
                proposal_type="add_deliverable",
                target_entity_id=None,
                proposed_title="Core Clinic Website Pages (5 Pages)",
                proposed_description=(
                    "Include five core website pages: Home, About, Services, Appointment Booking, and Contact."
                ),
                rationale="Locks down exact site map deliverables requested by the clinic.",
                impact_summary="Adds a verified core-pages deliverable listing all five requested pages.",
            ),
            LLMFeedbackProposalCandidate(
                source_response_id=resp.id,
                verbatim_quote=quote_or_fallback(
                    "The clinic will supply our logo and existing clinic photographs."
                ),
                proposal_type="clarify_decision",
                target_entity_id=None,
                proposed_title="Content Responsibility — Clinic Logo & Photographs",
                proposed_description=(
                    "Meridian Physiotherapy Clinic will supply its logo and existing clinic photographs "
                    "(handover schedule still to be confirmed)."
                ),
                rationale="Identifies asset ownership without skipping formal ledger confirmation.",
                impact_summary="Adds an unresolved Decision Ledger question for branding handover.",
            ),
            LLMFeedbackProposalCandidate(
                source_response_id=resp.id,
                verbatim_quote=quote_or_fallback(
                    "Also add automated monthly SMS promotional blasts."
                ),
                proposal_type="add_requirement",
                target_entity_id=None,
                proposed_title="Automated Monthly SMS Promotional Blasts",
                proposed_description=(
                    "Add recurring automated SMS promotional campaigns for existing clinic patients."
                ),
                rationale="Additional marketing scope beyond core physiotherapy booking launch.",
                impact_summary="Out-of-scope expansion candidate; reject to keep MVP launch focused.",
            ),
        ]
        usage = TokenUsageMetadata(
            usage_metadata_available=True,
            prompt_token_count=0,
            candidates_token_count=0,
            total_token_count=0,
        )
        return (
            LLMFeedbackDecompositionOutput(proposals=proposals),
            "local-deterministic-demo",
            usage,
        )


class DemoFeedbackRevisionPlanner:
    """Deterministic Phase 3 planner producing semantic-validated delta ops from accepted/edited proposals."""

    def plan(
        self,
        *,
        project_context: Dict[str, object],
        eligible_proposals,
    ) -> Tuple[LLMFeedbackRevisionDeltaOutput, str, Optional[TokenUsageMetadata]]:
        req_ops: List[LLMRequirementDeltaOp] = []
        del_ops: List[LLMDeliverableDeltaOp] = []
        brief_patches: List[LLMBriefSectionPatch] = []
        decisions: List[LLMSuggestedDecisionOp] = []

        for item in eligible_proposals:
            prop = item.proposal
            pid = prop.id
            target = (prop.target_entity_id or "").strip()
            eff_title = (item.effective_title or "").strip()
            eff_desc = (item.effective_description or "").strip()

            if target == "REQ-004":
                req_ops.append(
                    LLMRequirementDeltaOp(
                        source_proposal_id=pid,
                        action="modify",
                        target_requirement_id="REQ-004",
                        title=eff_title or "Online Appointment Booking",
                        description=(
                            "Patients can view available slots, select an appointment, enter contact "
                            "details, and receive booking confirmations. Clinic staff can manage "
                            "appointment availability."
                        ),
                        category="functional",
                        priority="HIGH",
                        proposed_status="CONFIRMED",
                        rationale=(
                            "Core booking and staff availability workflow defined in client feedback; "
                            "business hours and buffer times remain under open scheduling rules."
                        ),
                    )
                )
            elif target == "REQ-005":
                desc_val = eff_desc or (
                    "The client prefers Razorpay for online payments. Treat this as a stated "
                    "preference, not a final gateway selection. Confirm the gateway selection "
                    "and merchant account onboarding before implementation."
                )
                req_ops.append(
                    LLMRequirementDeltaOp(
                        source_proposal_id=pid,
                        action="modify",
                        target_requirement_id="REQ-005",
                        title="Online Payments (Razorpay Preferred — To Be Confirmed)",
                        description=desc_val,
                        category="technical",
                        priority="HIGH",
                        proposed_status="UNCLEAR",
                        rationale=(
                            "Razorpay is recorded strictly as a client preference; final gateway "
                            "confirmation and merchant onboarding remain pending."
                        ),
                    )
                )
                decisions.append(
                    LLMSuggestedDecisionOp(
                        source_proposal_id=pid,
                        title="Online Payment Gateway & Merchant Onboarding",
                        category="payment",
                        impact="HIGH",
                        why_it_matters="Final payment gateway selection and merchant account onboarding must be confirmed before implementation.",
                        clarification_question="Client prefers Razorpay; confirm final payment gateway selection and merchant account onboarding timeline.",
                        linked_requirement_ids=["REQ-005"],
                    )
                )
            elif prop.proposal_type == "add_deliverable":
                del_ops.append(
                    LLMDeliverableDeltaOp(
                        source_proposal_id=pid,
                        action="add" if not target.startswith("DEL-") else "modify",
                        target_deliverable_id=target if target.startswith("DEL-") else None,
                        source_requirement_id=None,
                        title="Core Website Pages: Home, About, Services, Appointment Booking, and Contact",
                        description="Five core public website pages requested by the clinic.",
                        estimated_hours=24.0,
                    )
                )
            elif prop.proposal_type == "clarify_decision":
                decisions.append(
                    LLMSuggestedDecisionOp(
                        source_proposal_id=pid,
                        title="Content Responsibility — Clinic Logo & Photographs",
                        category="content",
                        impact="MEDIUM",
                        why_it_matters="Clinic will supply logo and existing photographs; confirm final handover date and formats.",
                        clarification_question="Clinic will supply logo and existing photographs; confirm handover date and asset formats.",
                        linked_requirement_ids=["REQ-001"],
                    )
                )
                brief_patches.append(
                    LLMBriefSectionPatch(
                        source_proposal_id=pid,
                        section="responsibilities",
                        operation="append_items",
                        items=[
                            "Client to supply clinic logo and existing clinic photographs (formal handover schedule to be confirmed).",
                        ],
                    )
                )

        if not brief_patches:
            brief_patches.append(
                LLMBriefSectionPatch(
                    source_proposal_id=eligible_proposals[0].proposal.id,
                    section="constraints_and_deadlines",
                    operation="append_items",
                    items=[
                        "Online payment gateway preference (Razorpay) and merchant onboarding remain pending final confirmation.",
                    ],
                )
            )

        delta = LLMFeedbackRevisionDeltaOutput(
            requirement_ops=req_ops,
            deliverable_ops=del_ops,
            brief_section_patches=brief_patches,
            suggested_decisions=decisions,
            ambiguity_and_conflict_flags=[],
            revision_summary=(
                "Staged client feedback proposals: confirmed REQ-004 booking workflow, updated "
                "REQ-005 with Razorpay preference pending gateway & merchant onboarding confirmation, "
                "locked 5 core pages on deliverables, and clarified clinic-supplied branding under DEC-004."
            ),
        )
        usage = TokenUsageMetadata(
            usage_metadata_available=True,
            prompt_token_count=0,
            candidates_token_count=0,
            total_token_count=0,
        )
        return delta, "local-deterministic-demo", usage


def build_demo_server_app(port: int = 8788, frontend_port: int = 3100):
    base_url = f"http://127.0.0.1:{port}"
    stub = EphemeralAuthStub(base_url)

    # Monkeypatch ONLY in-memory inside this standalone tutorial server process
    analyzer_mod.GeminiRequirementExtractor = DemoRequirementExtractor  # type: ignore[misc, assignment]

    demo_settings = Settings(
        app_env="development",
        gemini_api_key="local-demo-disabled-key",
        gemini_model="gemini-3.5-flash-lite",
        turnstile_enabled=False,
        frontend_origin=f"http://localhost:{frontend_port},http://127.0.0.1:{frontend_port}",
        allowed_hosts="localhost,127.0.0.1",
        supabase_url=base_url,
        supabase_publishable_key="demo-publishable-key",
        supabase_secret_key="demo-secret-key",
        client_analyses_per_minute=60,
        client_analyses_per_day=200,
        project_ops_per_minute=600,
        public_review_reads_per_minute=200,
        public_review_writes_per_minute=200,
    )

    store = InMemoryProjectStore()
    decomposer = DemoFeedbackDecomposer()
    planner = DemoFeedbackRevisionPlanner()

    app = create_app(demo_settings)
    app.dependency_overrides[get_settings] = lambda: demo_settings
    app.dependency_overrides[get_cloud_store] = lambda: store
    app.dependency_overrides[get_feedback_decomposer_override] = lambda: decomposer
    app.dependency_overrides[get_feedback_revision_planner_override] = lambda: planner

    auth_router = APIRouter()

    @auth_router.get("/auth/v1/.well-known/jwks.json")
    def get_demo_jwks():
        return stub.jwks

    @auth_router.post("/auth/v1/token")
    async def post_demo_token(request: Request):
        return stub.session_payload()

    @auth_router.get("/auth/v1/user")
    def get_demo_user():
        return stub.user_payload()

    @auth_router.post("/auth/v1/logout")
    def post_demo_logout():
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @auth_router.post("/auth/v1/signup")
    def post_demo_signup():
        return stub.session_payload()

    app.include_router(auth_router)

    @app.middleware("http")
    async def demo_auth_cors_middleware(request: Request, call_next):
        origin = request.headers.get("origin", "")
        if request.url.path.startswith("/auth/v1"):
            if request.method == "OPTIONS":
                resp = Response(status_code=status.HTTP_200_OK)
            else:
                resp = await call_next(request)
            if origin:
                resp.headers["Access-Control-Allow-Origin"] = origin
            else:
                resp.headers["Access-Control-Allow-Origin"] = "*"
            resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS"
            resp.headers["Access-Control-Allow-Headers"] = (
                request.headers.get("access-control-request-headers")
                or "authorization, apikey, content-type, x-client-info, x-supabase-api-version"
            )
            return resp
        return await call_next(request)

    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="Run BriefReady Local Demo Tutorial Server")
    parser.add_argument("--port", type=int, default=8788)
    parser.add_argument("--frontend-port", type=int, default=3100)
    args = parser.parse_args()
    app = build_demo_server_app(port=args.port, frontend_port=args.frontend_port)
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
