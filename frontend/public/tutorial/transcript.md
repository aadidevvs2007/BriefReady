# BriefReady Walkthrough v3 Transcript

Complete chapter-by-chapter transcript synchronized with `briefready-walkthrough-v3.mp4`.

> **Version history note:** Tutorial v3 supersedes walkthrough v2 (`7450e13`, 11 chapters, `07:12`) and expands coverage to include safe open-draft replacement, bidirectionally restored revisions, review-link revocation/replacement, brief `.md`/`.txt`/`.docx` export, and saved-edit preservation on accept triage. Tutorial v2 remains preserved cleanly in Git history at commit `7450e13`.

## Chapters

- **[00:00] 1. Introduction & Project Creation** (00:46)
- **[00:46] 2. Evidence, Clarifications & Decision Ledger** (00:43)
- **[01:29] 3. Scope Risk, Readiness & Traceability** (00:35)
- **[02:05] 4. Editable Brief, Deliverables & Manual Protection** (00:24)
- **[02:28] 5. Client Review Link & Frozen Snapshot** (00:25)
- **[02:53] 6. Client Feedback Submission** (00:23)
- **[03:16] 7. Feedback Intelligence & Provenance** (00:21)
- **[03:37] 8. Proposal Triage, Editing & Guardrails** (00:39)
- **[04:16] 9. Safe Draft Generation & Replacement** (00:25)
- **[04:41] 10. Comparison, Provenance & Owner Approval** (00:27)
- **[05:07] 11. Immutable History, Link Replacement & Export** (00:33)
- **[05:41] 12. Privacy, Grounding & Approval Safeguards** (00:18)

---

## 1. Introduction & Project Creation (00:00)

*Launching BriefReady in Local Demo mode, signing in, creating a clinic website project, and inspecting initial analysis.*

**[00:00]** Welcome to BriefReady. In this walkthrough, we'll explore how to turn project requests into clear, structured and actionable project briefs.

**[00:11]** We are running completely offline in Local Demo mode on localhost, using an in-memory project store and deterministic demo responders with zero live Gemini calls.

**[00:22]** After signing in to the Project Library, we start a new workspace for Meridian Physiotherapy Clinic, enter the client request, confirm processing, and run analysis.

**[00:34]** Stage one immediately separates confirmed scope like responsive pages and services overview from unclear scope like online booking, online payments, and urgent ASAP timing.

## 2. Evidence, Clarifications & Decision Ledger (00:46)

*Verifying exact verbatim quotes, authoring client questions, and enforcing the Decision Ledger confirmation gate.*

**[00:46]** Switching to the Evidence tab highlights the exact verbatim substring behind each extracted requirement in the original request—never paraphrased or invented.

**[00:56]** In Stage two, Clarifications turns missing details and vague phrases into prioritised client questions while keeping internal developer notes isolated.

**[01:06]** Stage three is the Decision Ledger. Notice the confirmation guardrail: trying to mark a decision Confirmed without written client confirmation text is rejected immediately.

**[01:18]** Once real client direction is recorded, we explicitly confirm the resolved decision while keeping branding, booking rules, and payment gateway questions open.

## 3. Scope Risk, Readiness & Traceability (01:29)

*Inspecting weighted deterministic 0–100 readiness scoring, blocker caps, approved traceability links, and scope impact previews.*

**[01:29]** Stage four computes deterministic Readiness from zero to one hundred across Scope Clarity at thirty-five percent, Decision Completeness at thirty, Dependencies at twenty, and Delivery at fifteen.

**[01:43]** Open blockers cap readiness automatically. Below, Requirement Traceability links requirements, risks, and deliverables so you can approve dependencies cleanly.

**[01:55]** Before changing agreed scope, the Scope Impact Simulator traces downstream deliverables and lets you cancel safely without mutating the baseline.

## 4. Editable Brief, Deliverables & Manual Protection (02:05)

*Customizing brief overview text, deliverable hour estimates, custom checklist items, and saving Revision 1.*

**[02:05]** In Stage five, the Project Brief separates confirmed scope from open questions marked To be confirmed. Owners can edit overview sections cleanly.

**[02:15]** We also refine deliverable hour estimates, add a custom deliverable, and save cloud Revision one. Manual edits and checklist selections stay protected across future updates.

## 5. Client Review Link & Frozen Snapshot (02:28)

*Previewing the strict allowlisted client view and creating a scoped hash-protected fragment link.*

**[02:28]** To collect structured client feedback, click Share for review and Preview Client View. Only allowlisted scope items appear; internal notes and risk internals remain excluded.

**[02:41]** Create Review Link issues a fourteen-day capability link carrying its token in the URL fragment, while storage saves only an S H A two-fifty-six hash of the frozen version-one snapshot.

## 6. Client Feedback Submission (02:53)

*Opening the review link in an unauthenticated browser session, verifying token scrubbing, and submitting clinic feedback.*

**[02:53]** Opening the review URL in a separate unauthenticated browser immediately stores the token in session storage and scrubs it from the address bar.

**[03:02]** Clinic coordinator Doctor Maya Lin selects Request changes and details booking steps, a Razorpay preference, five website pages, clinic photos, and an optional SMS campaign idea.

## 7. Feedback Intelligence & Provenance (03:16)

*Loading client responses in the owner brief and decomposing them into quote-verified atomic proposals.*

**[03:16]** Back in the owner workspace, clicking Refresh Status loads Doctor Maya Lin's persisted response inside Client Feedback Intelligence.

**[03:25]** After acknowledging processing, Analyse Feedback runs the local demo decomposer, producing five atomic proposals—each anchored side-by-side to a verified verbatim quote.

## 8. Proposal Triage, Editing & Guardrails (03:37)

*Accepting booking and pages proposals, editing the Razorpay preference proposal, saving edits before accepting, and rejecting out-of-scope campaigns.*

**[03:37]** Remember: accepting a feedback proposal stages a brief update, not a confirmed Decision Ledger entry. First we accept the appointment booking workflow proposal.

**[03:49]** Next, for online payments, we click Edit, clarify that Razorpay is a stated preference pending final gateway selection and merchant onboarding, click Save Edit, and then click Accept.

**[04:02]** BriefReady preserves our saved edits cleanly on acceptance. We then accept the five website pages, accept clinic photo clarification, and reject the out-of-scope SMS promotional blasts.

## 9. Safe Draft Generation & Replacement (04:16)

*Generating Draft Revision 2 without altering Revision 1, then safely replacing the open draft as Revision 3.*

**[04:16]** With four verified proposals staged, clicking Generate Updated Brief Draft validates proposal provenance and creates Draft Revision two, Pending Owner Approval—leaving Revision one untouched.

**[04:29]** If you adjust wording and regenerate while a draft is open, BriefReady prevents silent overwrites and lets you choose Discard Existing Draft and Regenerate to produce Draft Revision three safely.

## 10. Comparison, Provenance & Owner Approval (04:41)

*Verifying exact canonical baseline hashes, inspecting scoped requirement and decision diffs, and approving Revision 3.*

**[04:41]** Clicking Review Draft Changes verifies the exact canonical baseline hash and opens side-by-side comparison. Booking workflow is confirmed while online payments stay Unclear with Razorpay preference preserved.

**[04:55]** The five core pages and unconfirmed branding clarification appear cleanly alongside verbatim quote provenance. Clicking Approve Draft and Make Current locks Revision three as our approved milestone.

## 11. Immutable History, Link Replacement & Export (05:07)

*Restoring revisions non-destructively in both directions, revoking outdated review links, issuing an updated link, and exporting deliverables.*

**[05:07]** Inside Immutable Revision History, restoring Revision one creates approved Revision four without erasing history, and restoring Revision three cleanly brings back Revision five.

**[05:19]** In Share for review, the earlier version-one link is automatically flagged Outdated Snapshot. We revoke it and issue a fresh review link pointing to Revision five.

**[05:30]** Finally, Export Brief downloads the finalized brief as Markdown, Plain Text, or Word Docx alongside complete JSON backups and reports.

## 12. Privacy, Grounding & Approval Safeguards (05:41)

*Summarizing evidence grounding, canonical baseline integrity, and explicit separation of feedback vs formal client approval.*

**[05:41]** Every step in BriefReady keeps accountability crystal clear: client comments never auto-confirm decisions, edits and baselines are hash-verified, and manual work stays protected.

**[05:53]** Thanks for watching the BriefReady version three walkthrough.
