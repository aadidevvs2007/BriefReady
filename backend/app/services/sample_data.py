"""Illustrative sample requests and clearly labelled demonstration fixtures.

Sample data is strictly illustrative and is never disguised as a live Gemini analysis.
"""

from typing import Dict, List
from pydantic import BaseModel
from app.intelligence.extraction import (
    LLMContradictionCandidate,
    LLMExtractedRequirement,
    LLMExtractionOutput,
    LLMVagueTermSignal,
)


class SampleRequestPreset(BaseModel):
    """Metadata and text for an illustrative sample project request."""

    id: str
    title: str
    subtitle: str
    optional_project_type: str
    original_request: str
    is_illustrative: bool = True


SAMPLE_PRESETS: List[SampleRequestPreset] = [
    SampleRequestPreset(
        id="sample-vague-ecommerce",
        title="1. Vague E-Commerce Request",
        subtitle="Illustrative sample: underspecified scope, payment ambiguity, and 'ASAP' urgency",
        optional_project_type="ecommerce",
        original_request=(
            "Build a modern e-commerce website with payment integration. "
            "Customers should be able to view products and buy online. "
            "Make it fast, user-friendly, and complete it ASAP."
        ),
    ),
    SampleRequestPreset(
        id="sample-detailed-portfolio",
        title="2. Detailed Portfolio Website",
        subtitle="Illustrative sample: explicit page count, sections, date, and content ownership",
        optional_project_type="website",
        original_request=(
            "Create a 4-page portfolio website for an independent architectural photographer. "
            "Required pages: Home, Selected Works, About, and Contact. "
            "The Contact page must include a contact form that sends submissions to studio@example.com. "
            "The site must be responsive on mobile and desktop. "
            "I will provide all high-resolution photographs and written bio text by June 5. "
            "Target launch deadline is June 20, 2026."
        ),
    ),
    SampleRequestPreset(
        id="sample-contradiction-pages",
        title="3. Request with Potential Contradictions",
        subtitle="Illustrative sample: conflicting page counts and offline vs. real-time cloud sync",
        optional_project_type="software_platform",
        original_request=(
            "Create a five-page website and companion field tool for our service team. "
            "The website must include separate Home, About, Services, Portfolio, Blog, Contact and Pricing pages. "
            "The companion app must work entirely offline for field technicians, while also needing to "
            "synchronise customer information with the cloud in real time."
        ),
    ),
]


SAMPLE_EXTRACTION_FIXTURES: Dict[str, LLMExtractionOutput] = {
    "sample-vague-ecommerce": LLMExtractionOutput(
        project_type="ecommerce",
        project_type_label="E-Commerce Website",
        project_summary=(
            "Client requests an e-commerce website with online product browsing, "
            "purchasing, and payment integration on an urgent ('ASAP') schedule."
        ),
        requirements=[
            LLMExtractedRequirement(
                id="REQ-001",
                title="E-Commerce Website Deliverable",
                description="Build an online storefront website for selling products.",
                category="deliverable",
                classification_candidate="CONFIRMED",
                evidence_quote="e-commerce website",
                explanation="Explicitly requested as the primary deliverable.",
                priority="HIGH",
            ),
            LLMExtractedRequirement(
                id="REQ-002",
                title="Product Viewing Capability",
                description="Customers must be able to browse and view products.",
                category="functional",
                classification_candidate="CONFIRMED",
                evidence_quote="view products",
                explanation="Explicitly stated customer capability without catalogue size details.",
                priority="HIGH",
            ),
            LLMExtractedRequirement(
                id="REQ-003",
                title="Online Purchasing Flow",
                description="Customers need to purchase products online.",
                category="functional",
                classification_candidate="UNCLEAR",
                evidence_quote="buy online",
                explanation="Mentions online purchasing, but checkout steps, guest vs. account flow, and shipping rules are unspecified.",
                priority="HIGH",
            ),
            LLMExtractedRequirement(
                id="REQ-004",
                title="Payment Integration",
                description="Integrate online payment processing into the site.",
                category="technical",
                classification_candidate="UNCLEAR",
                evidence_quote="payment integration",
                explanation="Payment gateway provider, currencies, and accepted payment methods are not stated.",
                priority="HIGH",
            ),
            LLMExtractedRequirement(
                id="REQ-005",
                title="Modern Visual Design",
                description="Website should follow a modern visual aesthetic.",
                category="design",
                classification_candidate="UNCLEAR",
                evidence_quote="modern",
                explanation="'Modern' is subjective without brand guidelines or visual references.",
                priority="MEDIUM",
            ),
            LLMExtractedRequirement(
                id="REQ-006",
                title="Performance & Usability Expectations",
                description="Site is expected to be fast and user-friendly.",
                category="quality",
                classification_candidate="UNCLEAR",
                evidence_quote="fast, user-friendly",
                explanation="No target load times, accessibility standards, or UX benchmarks are specified.",
                priority="MEDIUM",
            ),
            LLMExtractedRequirement(
                id="REQ-007",
                title="Urgent Delivery Expectation (ASAP)",
                description="Client requests completion as soon as possible.",
                category="deadline",
                classification_candidate="UNCLEAR",
                evidence_quote="complete it ASAP",
                explanation="Indicates urgency, but provides no calendar date or launch milestone.",
                priority="HIGH",
            ),
        ],
        vague_term_signals=[
            LLMVagueTermSignal(
                term="modern",
                evidence_quote="modern",
                needs_clarification=True,
                reason="Subjective visual style with no reference sites or brand system.",
                suggested_clarification="Ask the client for 2-3 reference storefronts and brand assets.",
            ),
            LLMVagueTermSignal(
                term="fast",
                evidence_quote="fast",
                needs_clarification=True,
                reason="No measurable latency or Core Web Vitals target provided.",
                suggested_clarification="Confirm target page-load speed and image optimization expectations.",
            ),
            LLMVagueTermSignal(
                term="user-friendly",
                evidence_quote="user-friendly",
                needs_clarification=True,
                reason="Usability expectations and target shopper personas are undefined.",
                suggested_clarification="Clarify primary shopper devices and accessibility expectations.",
            ),
            LLMVagueTermSignal(
                term="ASAP",
                evidence_quote="ASAP",
                needs_clarification=True,
                reason="Urgency stated without an exact calendar date.",
                suggested_clarification="Establish a concrete target launch date and MVP cut-off.",
            ),
        ],
        contradiction_candidates=[],
        draft_acceptance_criteria_suggestions=[
            "Shoppers can browse the confirmed product catalogue on mobile and desktop browsers.",
            "Test checkout succeeds end-to-end in the selected payment gateway sandbox mode.",
        ],
        optional_ai_suggestions=[
            "Consider launching Phase 1 with a single payment gateway (e.g., Stripe) to meet an urgent timeline.",
        ],
    ),
    "sample-detailed-portfolio": LLMExtractionOutput(
        project_type="website",
        project_type_label="Portfolio Website",
        project_summary=(
            "4-page responsive portfolio website for an independent architectural photographer, "
            "including Home, Selected Works, About, and Contact with email form routing and a June 20, 2026 deadline."
        ),
        requirements=[
            LLMExtractedRequirement(
                id="REQ-001",
                title="4-Page Portfolio Website",
                description="Build a 4-page portfolio website for an architectural photographer.",
                category="quantitative",
                classification_candidate="CONFIRMED",
                evidence_quote="4-page portfolio website",
                explanation="Explicit page count and website purpose are specified.",
                priority="HIGH",
            ),
            LLMExtractedRequirement(
                id="REQ-002",
                title="Required Sitemap Pages",
                description="Include exactly four named pages: Home, Selected Works, About, and Contact.",
                category="deliverable",
                classification_candidate="CONFIRMED",
                evidence_quote="Required pages: Home, Selected Works, About, and Contact.",
                explanation="All four pages are explicitly listed and match the 4-page count.",
                priority="HIGH",
            ),
            LLMExtractedRequirement(
                id="REQ-003",
                title="Contact Form with Email Routing",
                description="Contact page includes a form delivering submissions to studio@example.com.",
                category="functional",
                classification_candidate="CONFIRMED",
                evidence_quote="contact form that sends submissions to studio@example.com",
                explanation="Form behavior and recipient email address are explicitly confirmed.",
                priority="MEDIUM",
            ),
            LLMExtractedRequirement(
                id="REQ-004",
                title="Responsive Mobile & Desktop Support",
                description="Website must render responsively across mobile and desktop viewports.",
                category="quality",
                classification_candidate="CONFIRMED",
                evidence_quote="responsive on mobile and desktop",
                explanation="Target device classes are clearly specified.",
                priority="MEDIUM",
            ),
            LLMExtractedRequirement(
                id="REQ-005",
                title="Client Content & Photo Delivery Responsibility",
                description="Client will supply high-resolution photographs and written bio copy by June 5.",
                category="responsibility",
                classification_candidate="CONFIRMED",
                evidence_quote="I will provide all high-resolution photographs and written bio text by June 5.",
                explanation="Content ownership and asset handoff date are clearly stated.",
                priority="MEDIUM",
            ),
            LLMExtractedRequirement(
                id="REQ-006",
                title="Target Launch Deadline",
                description="Final launch target is June 20, 2026.",
                category="deadline",
                classification_candidate="CONFIRMED",
                evidence_quote="Target launch deadline is June 20, 2026.",
                explanation="Exact calendar deadline is explicitly stated.",
                priority="HIGH",
            ),
        ],
        vague_term_signals=[],
        contradiction_candidates=[],
        draft_acceptance_criteria_suggestions=[
            "All 4 pages render cleanly on mobile and desktop viewports with client-supplied photography.",
            "Submitting the Contact form delivers a formatted message to studio@example.com.",
        ],
        optional_ai_suggestions=[
            "Confirm image optimization/WebP conversion pipeline to keep high-resolution photo galleries fast.",
        ],
    ),
    "sample-contradiction-pages": LLMExtractionOutput(
        project_type="software_platform",
        project_type_label="Website & Field Companion Platform",
        project_summary=(
            "A company website paired with an offline-capable companion field tool for service technicians "
            "that also mentions real-time cloud synchronization."
        ),
        requirements=[
            LLMExtractedRequirement(
                id="REQ-001",
                title="Five-Page Website Scope",
                description="Deliver a five-page website for the service team.",
                category="quantitative",
                classification_candidate="CONFIRMED",
                evidence_quote="five-page website",
                explanation="States an explicit count of five pages.",
                priority="HIGH",
            ),
            LLMExtractedRequirement(
                id="REQ-002",
                title="Seven Named Website Pages",
                description="Include Home, About, Services, Portfolio, Blog, Contact, and Pricing as separate pages.",
                category="deliverable",
                classification_candidate="CONFIRMED",
                evidence_quote="separate Home, About, Services, Portfolio, Blog, Contact and Pricing pages",
                explanation="Explicitly enumerates seven individual pages.",
                priority="HIGH",
            ),
            LLMExtractedRequirement(
                id="REQ-003",
                title="Entirely Offline Field Mode",
                description="Companion field technician app must operate completely offline.",
                category="technical",
                classification_candidate="CONFIRMED",
                evidence_quote="work entirely offline",
                explanation="Explicitly mandates full offline operation for field technicians.",
                priority="HIGH",
            ),
            LLMExtractedRequirement(
                id="REQ-004",
                title="Real-Time Cloud Customer Sync",
                description="Companion tool must synchronize customer information with the cloud in real time.",
                category="technical",
                classification_candidate="CONFIRMED",
                evidence_quote="synchronise customer information with the cloud in real time",
                explanation="Explicitly requests real-time cloud synchronization.",
                priority="HIGH",
            ),
        ],
        vague_term_signals=[],
        contradiction_candidates=[
            LLMContradictionCandidate(
                description="Website specifies five pages while seven separate named pages are listed.",
                requirement_ids=["REQ-001", "REQ-002"],
                evidence_quotes=[
                    "five-page website",
                    "separate Home, About, Services, Portfolio, Blog, Contact and Pricing pages",
                ],
                suggested_resolution_question=(
                    "Should the website include all seven listed pages, or should two sections be merged to stay at five pages?"
                ),
            ),
            LLMContradictionCandidate(
                description="Field tool requires working entirely offline while also needing real-time cloud synchronization.",
                requirement_ids=["REQ-003", "REQ-004"],
                evidence_quotes=[
                    "work entirely offline",
                    "synchronise customer information with the cloud in real time",
                ],
                suggested_resolution_question=(
                    "When technicians have no connectivity, should updates queue locally and sync once online, or is continuous internet expected for real-time updates?"
                ),
            ),
        ],
        draft_acceptance_criteria_suggestions=[
            "Confirmed page list renders cleanly and navigates across all agreed pages.",
            "Field technician records persist reliably according to the confirmed offline/sync strategy.",
        ],
        optional_ai_suggestions=[
            "Consider an offline-first architecture with optimistic local writes and automatic background sync when connectivity returns.",
        ],
    ),
}


def find_matching_sample_preset(original_request: str) -> SampleRequestPreset | None:
    """Match an incoming request against one of the illustrative sample presets."""
    normalized = original_request.strip()
    for preset in SAMPLE_PRESETS:
        if preset.original_request.strip() == normalized:
            return preset
    return None
