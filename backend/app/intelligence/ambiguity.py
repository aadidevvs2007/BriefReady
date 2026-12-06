"""Contextual vague-language and ambiguity analysis."""

import re
from typing import Dict, List, Tuple
from app.intelligence.evidence import find_exact_evidence_matches
from app.intelligence.extraction import LLMVagueTermSignal
from app.schemas.analysis import EvidenceMatch, Requirement, VagueTerm


# Deterministic lexicon of common ambiguous scoping phrases and why they matter.
VAGUE_PHRASE_CATALOG: Dict[str, Tuple[str, str]] = {
    "modern": (
        "Visual style, layout references, typography, and component complexity are unspecified.",
        "Share 2-3 reference sites or define specific visual/design guidelines.",
    ),
    "simple": (
        "'Simple' does not define exact feature boundaries, page count, or workflow steps.",
        "List the exact features included in scope and any features explicitly out of scope.",
    ),
    "professional": (
        "'Professional' is subjective and does not specify branding, copywriting, or visual standards.",
        "Specify brand assets, design guidelines, or quality expectations.",
    ),
    "fast": (
        "Performance expectation is unmeasured (no target load time, Core Web Vitals, or latency SLA).",
        "Define measurable speed targets (e.g., page load under 2 seconds on 4G).",
    ),
    "quickly": (
        "Implies schedule urgency without a concrete delivery date or milestone schedule.",
        "Confirm a calendar target date and milestone review dates.",
    ),
    "quick": (
        "Implies schedule urgency or lightweight scope without measurable boundaries.",
        "Confirm target delivery dates and minimum launch scope.",
    ),
    "asap": (
        "Expresses urgency without a specific calendar deadline, timezone, or launch constraint.",
        "Confirm the exact target launch date or hard deadline.",
    ),
    "user-friendly": (
        "Usability expectation is unmeasurable without target audience, accessibility level, or UX criteria.",
        "Clarify target user personas, accessibility standards (e.g. WCAG AA), and key user flows.",
    ),
    "user friendly": (
        "Usability expectation is unmeasurable without target audience, accessibility level, or UX criteria.",
        "Clarify target user personas, accessibility standards (e.g. WCAG AA), and key user flows.",
    ),
    "advanced": (
        "'Advanced' implies non-trivial functionality without specifying exact capabilities.",
        "Break down the exact advanced features and edge cases required.",
    ),
    "scalable": (
        "Scalability targets (concurrent users, data volume, traffic spikes) are undefined.",
        "Specify expected user concurrency, data growth, and uptime/scaling requirements.",
    ),
    "secure": (
        "Security posture is unspecified (authentication, encryption, compliance, audit needs).",
        "Define required authentication methods, compliance standards, and data protection rules.",
    ),
    "easy to use": (
        "Usability expectation lacks concrete user workflows or acceptance criteria.",
        "Identify primary user personas and key task completion expectations.",
    ),
    "complete solution": (
        "Open-ended scope phrase that can trigger unbounded feature expectations.",
        "Enumerate all deliverables, integrations, and post-launch support boundaries.",
    ),
    "seamless": (
        "Does not specify integration protocols, latency, or fallback behavior.",
        "Specify how systems integrate and expected error/sync handling.",
    ),
    "intuitive": (
        "Subjective UX term without measurable navigation or onboarding criteria.",
        "Confirm key user journeys or provide wireframe/UI references.",
    ),
    "robust": (
        "Reliability, error-handling, and uptime expectations are not quantified.",
        "Specify uptime targets, error handling, and backup/recovery expectations.",
    ),
    "high quality": (
        "Quality bar and acceptance criteria are not defined objectively.",
        "Define testable acceptance criteria, browser/device support, and QA expectations.",
    ),
}

# Concrete qualifiers nearby that indicate a vague term may already be anchored.
PERFORMANCE_QUALIFIER_RE = re.compile(
    r"\b\d+\s*(?:ms|s|sec|seconds|minutes|req/s|rps)\b",
    re.IGNORECASE,
)
SECURITY_QUALIFIER_RE = re.compile(
    r"\b(?:wcag\s*[a-z]{1,3}|oauth2?|jwt|2fa|mfa|ssl|tls|gdpr|hipaa|pci[-\s]?dss|aes[-\s]?\d+)\b",
    re.IGNORECASE,
)
SCALE_QUALIFIER_RE = re.compile(
    r"\b\d+\s*(?:users|concurrent|requests|pages|screens|%)\b",
    re.IGNORECASE,
)


def _has_local_concrete_definition(
    original_request: str, phrase: str, start: int, end: int
) -> bool:
    """Check a tight local window for domain-appropriate concrete specifications."""
    window_start = max(0, start - 35)
    window_end = min(len(original_request), end + 35)
    snippet = original_request[window_start:window_end]
    phrase_lower = phrase.lower()

    if phrase_lower in {"fast", "quickly", "quick"}:
        return bool(PERFORMANCE_QUALIFIER_RE.search(snippet))
    if phrase_lower in {"secure"}:
        return bool(SECURITY_QUALIFIER_RE.search(snippet))
    if phrase_lower in {"scalable", "robust"}:
        return bool(SCALE_QUALIFIER_RE.search(snippet))
    if phrase_lower in {"asap"}:
        return bool(
            re.search(
                r"\b(?:20\d{2}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2})\b",
                snippet,
                re.IGNORECASE,
            )
        )
    return False


def _find_related_requirement_ids(
    term_lower: str, quote_lower: str, requirements: List[Requirement]
) -> List[str]:
    """Associate a vague term with requirements whose verified quote overlaps or matches."""
    related: List[str] = []
    for req in requirements:
        req_quote = (req.evidence_quote or "").lower()
        req_text = f"{req.title} {req.description}".lower()
        if (
            (quote_lower and req_quote and (quote_lower in req_quote or req_quote in quote_lower))
            or term_lower in req_quote
            or term_lower in req_text
        ):
            related.append(req.id)
    return related


def analyze_ambiguity(
    original_request: str,
    requirements: List[Requirement],
    llm_signals: List[LLMVagueTermSignal],
) -> List[VagueTerm]:
    """Combine deterministic phrase detection with LLM contextual interpretation."""
    results: List[VagueTerm] = []
    seen_keys: set[Tuple[str, int]] = set()
    counter = 1

    # 1. Process LLM contextual signals first so contextual clarifications take precedence.
    llm_by_term: Dict[str, LLMVagueTermSignal] = {}
    for sig in llm_signals:
        key = sig.term.strip().lower()
        if key:
            llm_by_term[key] = sig

    for sig in llm_signals:
        term_clean = sig.term.strip()
        if not term_clean:
            continue
        matches = find_exact_evidence_matches(original_request, sig.evidence_quote)
        if not matches:
            matches = find_exact_evidence_matches(original_request, term_clean)
        if not matches:
            # Skip ungrounded vague-term claims not present verbatim in request.
            continue

        for m in matches:
            seen_keys.add((term_clean.lower(), m.start))

        related_ids = _find_related_requirement_ids(
            term_clean.lower(), sig.evidence_quote.lower(), requirements
        )
        results.append(
            VagueTerm(
                id=f"VAG-{counter:03d}",
                term=term_clean,
                evidence_quote=matches[0].matched_text,
                evidence_matches=matches,
                needs_clarification=sig.needs_clarification,
                reason=sig.reason.strip(),
                suggested_clarification=sig.suggested_clarification.strip(),
                related_requirement_ids=related_ids,
            )
        )
        counter += 1

    # 2. Run deterministic lexicon scan for any missed terms, respecting contextual qualifiers.
    for phrase, (default_reason, default_clarification) in VAGUE_PHRASE_CATALOG.items():
        pattern = re.compile(rf"\b{re.escape(phrase)}\b", re.IGNORECASE)
        for match in pattern.finditer(original_request):
            phrase_lower = phrase.lower()
            # If LLM already explicitly judged this phrase as clarified, do not re-flag it.
            if phrase_lower in llm_by_term and not llm_by_term[phrase_lower].needs_clarification:
                continue

            if any(
                (phrase_lower == k_term and abs(k_start - match.start()) <= len(match.group(0)) + 25)
                for k_term, k_start in seen_keys
            ):
                continue

            # Contextual check: skip automatic flagging if concretely qualified nearby.
            if _has_local_concrete_definition(original_request, phrase, match.start(), match.end()):
                continue

            matched_text = original_request[match.start() : match.end()]
            all_matches = [
                EvidenceMatch(
                    start=m.start(),
                    end=m.end(),
                    matched_text=original_request[m.start() : m.end()],
                )
                for m in pattern.finditer(original_request)
            ]
            for am in all_matches:
                seen_keys.add((phrase_lower, am.start))

            related_ids = _find_related_requirement_ids(
                phrase_lower, matched_text.lower(), requirements
            )
            results.append(
                VagueTerm(
                    id=f"VAG-{counter:03d}",
                    term=matched_text,
                    evidence_quote=matched_text,
                    evidence_matches=all_matches,
                    needs_clarification=True,
                    reason=default_reason,
                    suggested_clarification=default_clarification,
                    related_requirement_ids=related_ids,
                )
            )
            counter += 1
            break  # One VagueTerm entry covers all occurrences via evidence_matches.

    return results
