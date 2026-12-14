# BriefReady Walkthrough v2 Transcript

Complete chapter-by-chapter transcript synchronized with `briefready-walkthrough-v2.mp4`.

## Chapters

- **[00:00] 1. Local Demo Setup & Original Brief** (00:49)
- **[00:49] 2. Editing the Project Brief & Deliverables** (00:29)
- **[01:19] 3. Requirements, Clarifications & Decision Ledger** (00:51)
- **[02:10] 4. Scope Risk & Readiness Analysis** (00:41)
- **[02:51] 5. Sharing a Scoped Client Review Link** (00:35)
- **[03:26] 6. Submitting Client Feedback via Review Portal** (00:37)
- **[04:03] 7. Analysing Client Feedback** (00:37)
- **[04:40] 8. Triaging Proposals & Guardrail Distinction** (00:41)
- **[05:21] 9. Generating an Updated Brief Draft Safely** (00:27)
- **[05:49] 10. Revision Comparison & Proposal Provenance** (00:41)
- **[06:30] 11. Approving Revisions, History & Restoration** (00:42)

---

## 1. Local Demo Setup & Original Brief (00:00)

*Signing into the local BriefReady walkthrough workspace, reviewing the LOCAL DEMO notice, and inspecting Revision 1 of the pre-seeded demo project.*

**[00:00]** Welcome to the updated BriefReady walkthrough. We are running BriefReady locally on localhost port three thousand in Local Demo mode, which you can see clearly in the header badge, status bar, and top disclosure strip.

**[00:16]** In this local demonstration environment, cloud storage uses an in-memory project store rather than PostgreSQL, and client feedback decomposition and draft brief generation use deterministic demo responses rather than live Google Gemini.

**[00:32]** After signing in to the Project Library, we open our pre-seeded demonstration workspace, Meridian Physiotherapy Portal, and inspect Stage five, Project Brief, alongside Revision one, Initial Approved Revision.

## 2. Editing the Project Brief & Deliverables (00:49)

*Reviewing and editing the project brief sections and deliverables checklist while protecting manual changes.*

**[00:49]** Chapter two: Project Brief and Deliverables. Here in Stage five, the generated brief keeps client-confirmed scope cleanly separated from unresolved items marked to be confirmed.

**[01:03]** You can refine brief sections like Project Overview and Constraints, update deliverable hour estimates, or add custom deliverables. Manual edits and checklist checkmarks are preserved across future rebuilds.

## 3. Requirements, Clarifications & Decision Ledger (01:19)

*Verifying verbatim client quotes, prioritizing clarification questions, and governing decisions with confirmation guardrails.*

**[01:19]** Chapter three: Requirements, Clarifications, and the Decision Ledger. In Stage one, Analyse and Review, clicking any requirement highlights its exact verbatim evidence phrase inside the original client request, alongside detected contradictions and missing decisions.

**[01:39]** In Stage two, Clarifications, missing information and ambiguous wording become prioritized client questions, keeping internal developer notes separate from client-facing wording.

**[01:52]** Stage three, Decision Ledger, tracks every scope decision across six explicit states. Notice the confirmation guardrail: attempting to mark an unresolved decision Confirmed without actual client confirmation text is blocked immediately.

## 4. Scope Risk & Readiness Analysis (02:10)

*Evaluating deterministic 0–100 completeness weights, high-severity blocker caps, traceability approvals, and scope impact previews.*

**[02:10]** Chapter four: Stage four, Scope Risk and Readiness. BriefReady calculates a transparent deterministic score from zero to one hundred across Scope Clarity at thirty-five percent, Decision Completeness at thirty percent, Dependency Resolution at twenty percent, and Delivery Definition at fifteen percent.

**[02:33]** Open high-severity blockers cap readiness so unresolved risks cannot look falsely ready. Below the risk register, Requirement Traceability and Scope Impact let you approve requirement-to-deliverable links and simulate ripple effects before modifying scope.

## 5. Sharing a Scoped Client Review Link (02:51)

*Previewing the allowlisted snapshot and generating a scoped one-time client review fragment URL.*

**[02:51]** Chapter five: Sharing a Client Review Link. Back in Stage five, Project Brief, click Share for review. Before sending anything, Preview Client View shows the exact frozen allowlisted snapshot your client will see—internal developer notes and risk internals remain excluded.

**[03:13]** Clicking Create Review Link issues a scoped fourteen-day review URL carrying the capability token in the fragment hash, backed by a SHA-two-fifty-six token hash in project storage.

## 6. Submitting Client Feedback via Review Portal (03:26)

*Opening the review link in a separate unauthenticated browser context and submitting multi-point change requests.*

**[03:26]** Chapter six: Submitting Client Feedback. Opening the review link in a separate unauthenticated browser context immediately extracts and scrubs the raw token from the address bar while displaying only the frozen version-one snapshot.

**[03:42]** Our client reviewer, Doctor Maya Lin, chooses Request changes and enters a four-point comment requesting a CSV appointment export, moving launch to June thirty, keeping mobile browser support unchanged, and adding automated WhatsApp reminders, then submits the response cleanly.

## 7. Analysing Client Feedback (04:03)

*Returning to the owner workspace, loading submitted client responses, and extracting quote-verified atomic proposals.*

**[04:03]** Chapter seven: Analysing Feedback in the Owner Workspace. Back on Stage five, clicking Refresh Status loads the persisted client response into Client Feedback Intelligence.

**[04:17]** We select the submission, acknowledge the AI disclosure, and explicitly click Analyse Feedback. In this Local Demo environment, the deterministic demo analyzer decomposes the multi-point comment into four atomic change proposals, each anchored to its verified verbatim quote and side-by-side source comment provenance.

## 8. Triaging Proposals & Guardrail Distinction (04:40)

*Accepting, editing, and rejecting individual proposals while clarifying that proposal acceptance does not confirm a Decision Ledger entry.*

**[04:40]** Chapter eight: Proposal Triage. Now the project owner reviews each suggestion individually: we accept the CSV export deliverable, edit the launch timeline proposal to clarify our June thirty milestone target, accept the mobile no-change confirmation, and reject the automated WhatsApp reminder expansion.

**[05:03]** Important guardrail: accepting a proposal in Feedback Intelligence only stages it for a draft brief update—accepting a proposal does not itself mean the client confirmed a formal Decision Ledger decision, which still requires recorded client confirmation wording.

## 9. Generating an Updated Brief Draft Safely (05:21)

*Generating Draft Revision 2 without silently overwriting the active approved project brief.*

**[05:21]** Chapter nine: Safe Draft Generation. Confirming processing and clicking Generate Updated Brief Draft computes bounded scope deltas against our saved working state and saves the result as Draft Revision two, Pending Owner Approval.

**[05:38]** Notice that our existing approved brief overview and workspace remain completely untouched and were never silently overwritten while this draft waits for review.

## 10. Revision Comparison & Proposal Provenance (05:49)

*Inspecting side-by-side brief diffs, readiness deltas, applied vs skipped proposals, and verbatim client quotes.*

**[05:49]** Chapter ten: Revision Comparison and Provenance. Clicking Review Changes and Approve opens the Revision Comparison dialog showing exact baseline-versus-draft differences, including the deterministic readiness change from fifty-four to fifty-eight and the added CSV export requirement and deliverable.

**[06:10]** Scrolling down reveals complete Feedback Proposal Provenance: both the accepted CSV export and owner-edited launch target appear as Applied Proposals with verified client quotes, while the unchanged mobile confirmation is transparently listed under Skipped Proposals with code NO APPLIED DELTA.

## 11. Approving Revisions, History & Restoration (06:30)

*Approving Draft Revision 2, reviewing immutable history, restoring Revision 1 safely as Revision 3, and keeping all prior revisions intact.*

**[06:30]** Chapter eleven: Approval, History, and Restoration. Satisfied with the comparison, we click Approve Draft and Make Current, locking Revision two as an immutable approved milestone and updating the brief and readiness score.

**[06:46]** In Immutable Revision History, both Revision one and Revision two remain preserved permanently. Clicking Restore on Revision one safely creates Revision three, Restored from Revision one, without erasing any previous milestone.

**[07:03]** That completes the end-to-end BriefReady scoping and client feedback revision workflow. Thanks for watching.
