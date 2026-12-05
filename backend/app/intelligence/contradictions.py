"""Potential contradiction detection engine (deterministic + LLM-assisted)."""

import re
from typing import Dict, List, Optional, Set, Tuple
from app.intelligence.evidence import find_exact_evidence_matches
from app.intelligence.extraction import LLMContradictionCandidate
from app.schemas.analysis import (
    Contradiction,
    ContradictionEvidence,
    Requirement,
)


WORD_NUMBERS: Dict[str, int] = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eleven": 11,
    "twelve": 12,
}

COMMON_PAGE_NAMES = (
    "home",
    "about",
    "services",
    "portfolio",
    "work",
    "projects",
    "blog",
    "contact",
    "pricing",
    "faq",
    "team",
    "testimonials",
    "shop",
    "store",
    "gallery",
    "careers",
    "case studies",
    "login",
    "signup",
)

PAGE_COUNT_RE = re.compile(
    r"\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)[-\s]+pages?\b",
    re.IGNORECASE,
)

DATE_MENTION_RE = re.compile(
    r"\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:,\s*\d{4})?|\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{2,4})\b",
    re.IGNORECASE,
)


def _parse_number_token(token: str) -> Optional[int]:
    cleaned = token.strip().lower()
    if cleaned.isdigit():
        return int(cleaned)
    return WORD_NUMBERS.get(cleaned)


def _find_requirement_for_quote(
    quote: str, requirements: List[Requirement]
) -> Optional[Requirement]:
    q_lower = quote.lower()
    for req in requirements:
        if req.evidence_quote and (
            q_lower in req.evidence_quote.lower()
            or req.evidence_quote.lower() in q_lower
        ):
            return req
    return None


def _detect_page_count_conflict(
    original_request: str, requirements: List[Requirement]
) -> Optional[Contradiction]:
    """Detect conflicts between an explicit page count and enumerated page names."""
    count_match = PAGE_COUNT_RE.search(original_request)
    if not count_match:
        return None

    declared_count = _parse_number_token(count_match.group(1))
    if declared_count is None:
        return None

    # Look for a clause enumerating pages/sections.
    page_list_pattern = re.compile(
        r"(?:required\s+pages?|pages?|sections?|include|including|with)\s*[:\-]?\s*([^\n.;]+)",
        re.IGNORECASE,
    )
    found_named_pages: List[str] = []
    list_quote: Optional[str] = None

    for clause_match in page_list_pattern.finditer(original_request):
        clause = clause_match.group(0)
        body = clause_match.group(1)
        # Skip the count phrase itself (e.g. "4-page portfolio website")
        if PAGE_COUNT_RE.search(clause) and "," not in body:
            continue

        # First try parsing explicit comma/and-separated page names in lists like
        # "Home, Selected Works, About, and Contact" or "Home, About, Services, Portfolio, Blog, Contact and Pricing pages"
        cleaned_body = re.sub(r"\b(?:separate|pages?|sections?)\b", "", body, flags=re.IGNORECASE).strip()
        raw_parts = [
            p.strip(" :.-")
            for p in re.split(r"\s*,\s*|\s+\band\b\s+", cleaned_body, flags=re.IGNORECASE)
            if p.strip(" :.-")
        ]
        # Filter out long non-page narrative clauses (page names are short, 1-3 words)
        if len(raw_parts) >= 2 and all(1 <= len(part.split()) <= 3 for part in raw_parts):
            found_named_pages = raw_parts
            list_quote = clause.strip()
            break

        names_in_clause = [
            name
            for name in COMMON_PAGE_NAMES
            if re.search(rf"\b{re.escape(name)}\b", clause, re.IGNORECASE)
        ]
        if len(names_in_clause) >= 2 and len(names_in_clause) != declared_count:
            found_named_pages = names_in_clause
            list_quote = clause.strip()
            break

    # Fallback: scan full request for named pages if at least 2 found and mismatched.
    if not list_quote:
        all_names = [
            name
            for name in COMMON_PAGE_NAMES
            if re.search(rf"\b{re.escape(name)}\b", original_request, re.IGNORECASE)
        ]
        if len(all_names) > declared_count:
            found_named_pages = all_names
            # Find shortest sentence containing at least 2 of the named pages
            for sentence in re.split(r"(?<=[.!?])\s+|\n+", original_request):
                s_names = [
                    name
                    for name in all_names
                    if re.search(rf"\b{re.escape(name)}\b", sentence, re.IGNORECASE)
                ]
                if len(s_names) >= 2:
                    list_quote = sentence.strip()
                    break

    if not list_quote or len(found_named_pages) == declared_count:
        return None

    count_quote = count_match.group(0)
    req_a = _find_requirement_for_quote(count_quote, requirements)
    req_b = _find_requirement_for_quote(list_quote, requirements)
    req_ids = []
    for r in (req_a, req_b):
        if r and r.id not in req_ids:
            req_ids.append(r.id)

    evidence: List[ContradictionEvidence] = [
        ContradictionEvidence(
            requirement_id=req_a.id if req_a else "REQ-COUNT",
            quote=count_quote,
            evidence_matches=find_exact_evidence_matches(original_request, count_quote),
        ),
        ContradictionEvidence(
            requirement_id=req_b.id if req_b else "REQ-LIST",
            quote=list_quote,
            evidence_matches=find_exact_evidence_matches(original_request, list_quote),
        ),
    ]

    return Contradiction(
        id="CON-001",
        description=(
            f"The request specifies {declared_count} page(s) ('{count_quote}'), "
            f"while {len(found_named_pages)} distinct pages are named "
            f"({', '.join(p.title() for p in found_named_pages)})."
        ),
        requirement_ids=req_ids,
        supporting_evidence=evidence,
        suggested_resolution_question=(
            f"You mentioned {declared_count} pages, but also listed {len(found_named_pages)} named pages "
            f"({', '.join(p.title() for p in found_named_pages)}). Should all {len(found_named_pages)} be separate pages, "
            f"or should some be combined into {declared_count} pages?"
        ),
        needs_human_review=True,
    )


def _detect_offline_vs_realtime_conflict(
    original_request: str, requirements: List[Requirement]
) -> Optional[Contradiction]:
    """Detect tension between strictly offline operation and real-time cloud sync."""
    offline_re = re.compile(
        r"\b(?:entirely|completely|100%|strictly|must work)\s+offline\b|\bno\s+internet\b",
        re.IGNORECASE,
    )
    realtime_re = re.compile(
        r"\b(?:real[-\s]?time\s+(?:cloud\s+)?sync(?:hronis(?:e|ation)|hroniz(?:e|ation))?|sync(?:hronis(?:e|ation)|hroniz(?:e|ation))\b[^.\n]{0,60}\breal[-\s]?time\b)",
        re.IGNORECASE,
    )

    off_match = offline_re.search(original_request)
    rt_match = realtime_re.search(original_request)
    if not off_match or not rt_match:
        return None

    off_quote = off_match.group(0)
    rt_quote = rt_match.group(0)
    req_a = _find_requirement_for_quote(off_quote, requirements)
    req_b = _find_requirement_for_quote(rt_quote, requirements)
    req_ids = [r.id for r in (req_a, req_b) if r]

    return Contradiction(
        id="CON-OFFLINE",
        description=(
            f"Potential operational conflict between strictly offline usage ('{off_quote}') "
            f"and real-time cloud synchronization ('{rt_quote}')."
        ),
        requirement_ids=list(dict.fromkeys(req_ids)),
        supporting_evidence=[
            ContradictionEvidence(
                requirement_id=req_a.id if req_a else "REQ-OFFLINE",
                quote=off_quote,
                evidence_matches=find_exact_evidence_matches(original_request, off_quote),
            ),
            ContradictionEvidence(
                requirement_id=req_b.id if req_b else "REQ-SYNC",
                quote=rt_quote,
                evidence_matches=find_exact_evidence_matches(original_request, rt_quote),
            ),
        ],
        suggested_resolution_question=(
            "Should the app work offline-first with queued background sync when online, "
            "or is live connectivity required for real-time synchronization?"
        ),
        needs_human_review=True,
    )


def _detect_conflicting_dates(
    original_request: str, requirements: List[Requirement]
) -> Optional[Contradiction]:
    """Detect multiple distinct deadline dates appearing in deadline/scope sentences."""
    deadline_reqs = [
        r for r in requirements if r.category == "deadline" and r.evidence_quote
    ]
    date_pairs: List[Tuple[str, str]] = []
    for req in deadline_reqs:
        for m in DATE_MENTION_RE.finditer(req.evidence_quote or ""):
            date_pairs.append((req.id, m.group(0)))

    distinct_dates = list(dict.fromkeys(d.lower() for _, d in date_pairs))
    if len(distinct_dates) < 2:
        return None

    first_id, first_date = date_pairs[0]
    second_id, second_date = next(
        (rid, dt) for rid, dt in date_pairs if dt.lower() != first_date.lower()
    )
    req_ids = list(dict.fromkeys([first_id, second_id]))

    return Contradiction(
        id="CON-DATE",
        description=(
            f"Multiple distinct dates appear in deadline statements ('{first_date}' and '{second_date}'), "
            "which may indicate conflicting milestones or final launch dates."
        ),
        requirement_ids=req_ids,
        supporting_evidence=[
            ContradictionEvidence(
                requirement_id=first_id,
                quote=first_date,
                evidence_matches=find_exact_evidence_matches(original_request, first_date),
            ),
            ContradictionEvidence(
                requirement_id=second_id,
                quote=second_date,
                evidence_matches=find_exact_evidence_matches(original_request, second_date),
            ),
        ],
        suggested_resolution_question=(
            f"Both '{first_date}' and '{second_date}' are mentioned as dates. "
            "Which date is the final launch deadline vs. an interim milestone?"
        ),
        needs_human_review=True,
    )


def detect_contradictions(
    original_request: str,
    requirements: List[Requirement],
    llm_candidates: List[LLMContradictionCandidate],
) -> List[Contradiction]:
    """Combine deterministic and LLM-assisted contradiction checks with reference validation."""
    valid_req_map: Dict[str, Requirement] = {req.id: req for req in requirements}
    contradictions: List[Contradiction] = []
    seen_descriptions: Set[str] = set()

    # 1. Deterministic checks
    deterministic = [
        _detect_page_count_conflict(original_request, requirements),
        _detect_offline_vs_realtime_conflict(original_request, requirements),
        _detect_conflicting_dates(original_request, requirements),
    ]

    for item in deterministic:
        if item is None:
            continue
        # Validate referenced requirement IDs exist in extracted requirements.
        filtered_req_ids = [rid for rid in item.requirement_ids if rid in valid_req_map]
        verified_evidence: List[ContradictionEvidence] = []
        for ev in item.supporting_evidence:
            if ev.evidence_matches:
                verified_evidence.append(ev)
        if len(verified_evidence) >= 2:
            contradictions.append(
                item.model_copy(
                    update={
                        "requirement_ids": filtered_req_ids,
                        "supporting_evidence": verified_evidence,
                    }
                )
            )
            seen_descriptions.add(item.description.lower()[:60])

    # 2. LLM-assisted candidates, validated against real requirements and exact quotes.
    for cand in llm_candidates:
        valid_ids = [rid for rid in cand.requirement_ids if rid in valid_req_map]
        if not valid_ids:
            # Do not accept hallucinated contradiction references with zero valid req IDs.
            continue

        evidence_list: List[ContradictionEvidence] = []
        for idx, quote in enumerate(cand.evidence_quotes):
            matches = find_exact_evidence_matches(original_request, quote)
            if not matches:
                continue
            linked_id = valid_ids[idx] if idx < len(valid_ids) else valid_ids[0]
            evidence_list.append(
                ContradictionEvidence(
                    requirement_id=linked_id,
                    quote=matches[0].matched_text,
                    evidence_matches=matches,
                )
            )

        # If LLM didn't pass two quotes separately, fall back to verified quotes on valid_ids.
        if len(evidence_list) < 2:
            for rid in valid_ids:
                req = valid_req_map[rid]
                if req.evidence_verified and req.evidence_quote and req.evidence_matches:
                    if not any(ev.requirement_id == rid for ev in evidence_list):
                        evidence_list.append(
                            ContradictionEvidence(
                                requirement_id=rid,
                                quote=req.evidence_quote,
                                evidence_matches=req.evidence_matches,
                            )
                        )

        if len(evidence_list) < 2:
            continue

        # Avoid duplicating an already captured deterministic contradiction covering the same req IDs.
        existing_id_sets = [set(c.requirement_ids) for c in contradictions if c.requirement_ids]
        if len(valid_ids) >= 2 and any(set(valid_ids) == s for s in existing_id_sets):
            continue

        desc_key = cand.description.strip().lower()[:60]
        if desc_key in seen_descriptions:
            continue
        seen_descriptions.add(desc_key)

        contradictions.append(
            Contradiction(
                id=f"CON-{len(contradictions) + 1:03d}",
                description=cand.description.strip(),
                requirement_ids=valid_ids,
                supporting_evidence=evidence_list,
                suggested_resolution_question=cand.suggested_resolution_question.strip(),
                needs_human_review=True,
            )
        )

    # Normalize sequential IDs CON-001, CON-002, ...
    normalized: List[Contradiction] = []
    for idx, c in enumerate(contradictions, start=1):
        normalized.append(c.model_copy(update={"id": f"CON-{idx:03d}"}))
    return normalized
