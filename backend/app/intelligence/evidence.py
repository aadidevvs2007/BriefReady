"""Evidence verification engine for BriefReady.

Every confirmed or unclear requirement must be backed by an exact verbatim
substring match calculated by Python against the original request string.
LLM-supplied offsets or fuzzy similarity are never accepted as proof.
"""

from typing import List, Optional, Tuple
from app.schemas.analysis import EvidenceMatch, Requirement


def find_exact_evidence_matches(
    original_request: str, quote: Optional[str]
) -> List[EvidenceMatch]:
    """Return all non-overlapping exact substring occurrences with Python offsets."""
    if not original_request or not quote:
        return []

    cleaned = quote.strip()
    if not cleaned:
        return []

    matches: List[EvidenceMatch] = []
    search_start = 0
    quote_len = len(cleaned)

    while search_start <= len(original_request) - quote_len:
        idx = original_request.find(cleaned, search_start)
        if idx == -1:
            break
        end = idx + quote_len
        matches.append(
            EvidenceMatch(
                start=idx,
                end=end,
                matched_text=original_request[idx:end],
            )
        )
        search_start = end

    return matches


def verify_quote_against_text(
    original_request: str, quote: Optional[str]
) -> Tuple[bool, List[EvidenceMatch], Optional[str]]:
    """Verify whether a quote appears verbatim in the original request."""
    if not quote or not quote.strip():
        return (
            False,
            [],
            "No verbatim quotation was provided; cannot verify against original request.",
        )

    matches = find_exact_evidence_matches(original_request, quote)
    if not matches:
        return (
            False,
            [],
            "Proposed quotation was not found verbatim in the original request; flagged for human review.",
        )

    return True, matches, None


def verify_requirement_evidence(
    original_request: str, requirement: Requirement
) -> Requirement:
    """Validate and update evidence status on a single requirement."""
    if requirement.evidence_source == "client_feedback":
        prov = requirement.feedback_provenance
        if (
            prov is not None
            and prov.quote_verified
            and prov.verbatim_quote.strip()
        ):
            return requirement.model_copy(
                update={
                    "evidence_quote": prov.verbatim_quote.strip(),
                    "evidence_matches": [],
                    "evidence_verified": True,
                    "verification_note": (
                        f"Verified against client review response {prov.source_response_id} "
                        f"(Proposal {prov.proposal_id}, snapshot #{prov.source_snapshot_hash[:8]})."
                    ),
                }
            )
        downgraded_status = (
            "UNCLEAR" if requirement.status == "CONFIRMED" else requirement.status
        )
        return requirement.model_copy(
            update={
                "status": downgraded_status,
                "evidence_matches": [],
                "evidence_verified": False,
                "verification_note": (
                    "Feedback provenance lacks a verified client response quotation; flagged for review."
                ),
            }
        )

    if requirement.status == "MISSING" and requirement.proposed_status == "MISSING":
        return requirement.model_copy(
            update={
                "evidence_quote": None,
                "evidence_matches": [],
                "evidence_verified": False,
                "verification_note": "Missing information has no source quotation.",
            }
        )

    verified, matches, failure_reason = verify_quote_against_text(
        original_request, requirement.evidence_quote
    )

    if verified:
        note = (
            f"Verified verbatim across {len(matches)} occurrences in the original request."
            if len(matches) > 1
            else None
        )
        return requirement.model_copy(
            update={
                "evidence_quote": requirement.evidence_quote.strip()
                if requirement.evidence_quote
                else None,
                "evidence_matches": matches,
                "evidence_verified": True,
                "verification_note": note,
            }
        )

    # Unsupported interpretations must never enter the confirmed brief.
    downgraded_status = (
        "UNCLEAR" if requirement.status == "CONFIRMED" else requirement.status
    )
    return requirement.model_copy(
        update={
            "status": downgraded_status,
            "evidence_matches": [],
            "evidence_verified": False,
            "verification_note": failure_reason,
        }
    )


def verify_all_requirements(
    original_request: str, requirements: List[Requirement]
) -> List[Requirement]:
    """Run independent evidence verification across all extracted requirements."""
    return [verify_requirement_evidence(original_request, req) for req in requirements]
