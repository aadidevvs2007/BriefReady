"""Narration script, chapters, and deterministic demo data for BriefReady Tutorial V3.

Covers all 19 workflow topics across 12 concise, well-paced chapters using
local deterministic fixtures and offline Windows TTS (zero Gemini API calls).
"""

from __future__ import annotations

from typing import List, TypedDict


class CueSpec(TypedDict):
    id: str
    scene: str
    text: str


class ChapterSpec(TypedDict):
    id: str
    number: int
    title: str
    description: str
    cues: List[CueSpec]


DEMO_CLINIC_REQUEST = (
    "Build a responsive Physiotherapy Clinic Website for Meridian Physiotherapy Clinic. "
    "The site must show a clinic services overview, mobile-friendly navigation, online appointment booking, "
    "online payments, and clear contact options. We need an urgent launch ASAP."
)

DEMO_OWNER_EDITED_REQ005_TITLE = (
    "Online Payments Preference — Razorpay (Pending Final Confirmation)"
)
DEMO_OWNER_EDITED_REQ005_DESC = (
    "The client prefers Razorpay for online payments. Treat this as a stated preference, "
    "not a final gateway selection. Confirm the gateway selection and merchant account "
    "onboarding before implementation."
)

DEMO_CLIENT_FEEDBACK_COMMENT = (
    "Patients should be able to view available slots, select an appointment, enter their contact details, "
    "and receive booking confirmations. Clinic staff should be able to manage appointment availability. "
    "We prefer Razorpay for online payments. Please include these 5 website pages: Home, About, Services, "
    "Appointment Booking, and Contact. The clinic will supply our logo and existing clinic photographs. "
    "Also add automated monthly SMS promotional blasts."
)

CHAPTER_SPECS: List[ChapterSpec] = [
    {
        "id": "ch1",
        "number": 1,
        "title": "Introduction & Project Creation",
        "description": "Launching BriefReady in Local Demo mode, signing in, creating a clinic website project, and inspecting initial analysis.",
        "cues": [
            {
                "id": "c1_1",
                "scene": "intro_landing",
                "text": "Welcome to BriefReady version three. BriefReady turns messy, informal client requests into verified requirements, governed decisions, and auditable project briefs.",
            },
            {
                "id": "c1_2",
                "scene": "login_projects",
                "text": "We are running completely offline in Local Demo mode on localhost, using an in-memory project store and deterministic demo responders with zero live Gemini calls.",
            },
            {
                "id": "c1_3",
                "scene": "workspace_create",
                "text": "After signing in to the Project Library, we start a new workspace for Meridian Physiotherapy Clinic, enter the client request, confirm processing, and run analysis.",
            },
            {
                "id": "c1_4",
                "scene": "dashboard_requirements",
                "text": "Stage one immediately separates confirmed scope like responsive pages and services overview from unclear scope like online booking, online payments, and urgent ASAP timing.",
            },
        ],
    },
    {
        "id": "ch2",
        "number": 2,
        "title": "Evidence, Clarifications & Decision Ledger",
        "description": "Verifying exact verbatim quotes, authoring client questions, and enforcing the Decision Ledger confirmation gate.",
        "cues": [
            {
                "id": "c2_1",
                "scene": "dashboard_evidence",
                "text": "Switching to the Evidence tab highlights the exact verbatim substring behind each extracted requirement in the original request—never paraphrased or invented.",
            },
            {
                "id": "c2_2",
                "scene": "clarifications_notes",
                "text": "In Stage two, Clarifications turns missing details and vague phrases into prioritised client questions while keeping internal developer notes isolated.",
            },
            {
                "id": "c2_3",
                "scene": "decisions_guardrail",
                "text": "Stage three is the Decision Ledger. Notice the confirmation guardrail: trying to mark a decision Confirmed without written client confirmation text is rejected immediately.",
            },
            {
                "id": "c2_4",
                "scene": "decisions_confirm_dec1",
                "text": "Once real client direction is recorded, we explicitly confirm the resolved decision while keeping branding, booking rules, and payment gateway questions open.",
            },
        ],
    },
    {
        "id": "ch3",
        "number": 3,
        "title": "Scope Risk, Readiness & Traceability",
        "description": "Inspecting weighted deterministic 0–100 readiness scoring, blocker caps, approved traceability links, and scope impact previews.",
        "cues": [
            {
                "id": "c3_1",
                "scene": "readiness_meter",
                "text": "Stage four computes deterministic Readiness from zero to one hundred across Scope Clarity at thirty-five percent, Decision Completeness at thirty, Dependencies at twenty, and Delivery at fifteen.",
            },
            {
                "id": "c3_2",
                "scene": "traceability_approve",
                "text": "Open blockers cap readiness automatically. Below, Requirement Traceability links requirements, risks, and deliverables so you can approve dependencies cleanly.",
            },
            {
                "id": "c3_3",
                "scene": "scope_impact_preview",
                "text": "Before changing agreed scope, the Scope Impact Simulator traces downstream deliverables and lets you cancel safely without mutating the baseline.",
            },
        ],
    },
    {
        "id": "ch4",
        "number": 4,
        "title": "Editable Brief, Deliverables & Manual Protection",
        "description": "Customizing brief overview text, deliverable hour estimates, custom checklist items, and saving Revision 1.",
        "cues": [
            {
                "id": "c4_1",
                "scene": "brief_manual_edit",
                "text": "In Stage five, the Project Brief separates confirmed scope from open questions marked To be confirmed. Owners can edit overview sections cleanly.",
            },
            {
                "id": "c4_2",
                "scene": "brief_deliverables_save",
                "text": "We also refine deliverable hour estimates, add a custom deliverable, and save cloud Revision one. Manual edits and checklist selections stay protected across future updates.",
            },
        ],
    },
    {
        "id": "ch5",
        "number": 5,
        "title": "Client Review Link & Frozen Snapshot",
        "description": "Previewing the strict allowlisted client view and creating a scoped hash-protected fragment link.",
        "cues": [
            {
                "id": "c5_1",
                "scene": "share_preview",
                "text": "To collect structured client feedback, click Share for review and Preview Client View. Only allowlisted scope items appear; internal notes and risk internals remain excluded.",
            },
            {
                "id": "c5_2",
                "scene": "share_create_link",
                "text": "Create Review Link issues a fourteen-day capability link carrying its token in the URL fragment, while storage saves only an S H A two-fifty-six hash of the frozen version-one snapshot.",
            },
        ],
    },
    {
        "id": "ch6",
        "number": 6,
        "title": "Client Feedback Submission",
        "description": "Opening the review link in an unauthenticated browser session, verifying token scrubbing, and submitting clinic feedback.",
        "cues": [
            {
                "id": "c6_1",
                "scene": "review_portal_open",
                "text": "Opening the review URL in a separate unauthenticated browser immediately stores the token in session storage and scrubs it from the address bar.",
            },
            {
                "id": "c6_2",
                "scene": "review_portal_submit",
                "text": "Clinic coordinator Doctor Maya Lin selects Request changes and details booking steps, a Razorpay preference, five website pages, clinic photos, and an optional SMS campaign idea.",
            },
        ],
    },
    {
        "id": "ch7",
        "number": 7,
        "title": "Feedback Intelligence & Provenance",
        "description": "Loading client responses in the owner brief and decomposing them into quote-verified atomic proposals.",
        "cues": [
            {
                "id": "c7_1",
                "scene": "feedback_load_responses",
                "text": "Back in the owner workspace, clicking Refresh Status loads Doctor Maya Lin's persisted response inside Client Feedback Intelligence.",
            },
            {
                "id": "c7_2",
                "scene": "feedback_analyze_proposals",
                "text": "After acknowledging processing, Analyse Feedback runs the local demo decomposer, producing five atomic proposals—each anchored side-by-side to a verified verbatim quote.",
            },
        ],
    },
    {
        "id": "ch8",
        "number": 8,
        "title": "Proposal Triage, Editing & Guardrails",
        "description": "Accepting booking and pages proposals, editing the Razorpay preference proposal, saving edits before accepting, and rejecting out-of-scope campaigns.",
        "cues": [
            {
                "id": "c8_1",
                "scene": "triage_guardrail_accept_booking",
                "text": "Remember: accepting a feedback proposal stages a brief update, not a confirmed Decision Ledger entry. First we accept the appointment booking workflow proposal.",
            },
            {
                "id": "c8_2",
                "scene": "triage_edit_razorpay",
                "text": "Next, for online payments, we click Edit, clarify that Razorpay is a stated preference pending final gateway selection and merchant onboarding, click Save Edit, and then click Accept.",
            },
            {
                "id": "c8_3",
                "scene": "triage_pages_logo_reject_sms",
                "text": "BriefReady preserves our saved edits cleanly on acceptance. We then accept the five website pages, accept clinic photo clarification, and reject the out-of-scope SMS promotional blasts.",
            },
        ],
    },
    {
        "id": "ch9",
        "number": 9,
        "title": "Safe Draft Generation & Replacement",
        "description": "Generating Draft Revision 2 without altering Revision 1, then safely replacing the open draft as Revision 3.",
        "cues": [
            {
                "id": "c9_1",
                "scene": "generate_draft_2",
                "text": "With four verified proposals staged, clicking Generate Updated Brief Draft validates proposal provenance and creates Draft Revision two, Pending Owner Approval—leaving Revision one untouched.",
            },
            {
                "id": "c9_2",
                "scene": "replace_draft_3",
                "text": "If you adjust wording and regenerate while a draft is open, BriefReady prevents silent overwrites and lets you choose Discard Existing Draft and Regenerate to produce Draft Revision three safely.",
            },
        ],
    },
    {
        "id": "ch10",
        "number": 10,
        "title": "Comparison, Provenance & Owner Approval",
        "description": "Verifying exact canonical baseline hashes, inspecting scoped requirement and decision diffs, and approving Revision 3.",
        "cues": [
            {
                "id": "c10_1",
                "scene": "compare_baseline_diffs",
                "text": "Clicking Review Draft Changes verifies the exact canonical baseline hash and opens side-by-side comparison. Booking workflow is confirmed while online payments stay Unclear with Razorpay preference preserved.",
            },
            {
                "id": "c10_2",
                "scene": "compare_provenance_approve",
                "text": "The five core pages and unconfirmed branding clarification appear cleanly alongside verbatim quote provenance. Clicking Approve Draft and Make Current locks Revision three as our approved milestone.",
            },
        ],
    },
    {
        "id": "ch11",
        "number": 11,
        "title": "Immutable History, Link Replacement & Export",
        "description": "Restoring revisions non-destructively in both directions, revoking outdated review links, issuing an updated link, and exporting deliverables.",
        "cues": [
            {
                "id": "c11_1",
                "scene": "history_restore_bidirectional",
                "text": "Inside Immutable Revision History, restoring Revision one creates approved Revision four without erasing history, and restoring Revision three cleanly brings back Revision five.",
            },
            {
                "id": "c11_2",
                "scene": "share_revoke_replace_link",
                "text": "In Share for review, the earlier version-one link is automatically flagged Outdated Snapshot. We revoke it and issue a fresh review link pointing to Revision five.",
            },
            {
                "id": "c11_3",
                "scene": "brief_export_menu",
                "text": "Finally, Export Brief downloads the finalized brief as Markdown, Plain Text, or Word Docx alongside complete JSON backups and reports.",
            },
        ],
    },
    {
        "id": "ch12",
        "number": 12,
        "title": "Privacy, Grounding & Approval Safeguards",
        "description": "Summarizing evidence grounding, canonical baseline integrity, and explicit separation of feedback vs formal client approval.",
        "cues": [
            {
                "id": "c12_1",
                "scene": "closing_safeguards_recap",
                "text": "Every step in BriefReady keeps accountability crystal clear: client comments never auto-confirm decisions, edits and baselines are hash-verified, and manual work stays protected.",
            },
            {
                "id": "c12_2",
                "scene": "closing_outro",
                "text": "Thanks for watching the BriefReady version three walkthrough.",
            },
        ],
    },
]
