# BriefReady Walkthrough Transcript

Complete chapter-by-chapter transcript synchronized with `briefready-walkthrough.mp4`.

## Chapters

- **[00:00] 1. Introduction to BriefReady** (00:51)
- **[00:51] 2. Project Library** (00:52)
- **[01:43] 3. Stage 1 — Analyse** (01:08)
- **[02:50] 4. Stage 2 — Clarify** (00:43)
- **[03:34] 5. Stage 3 — Decide** (01:04)
- **[04:38] 6. Stage 4 — Assess** (01:37)
- **[06:15] 7. Stage 5 — Deliver** (01:02)
- **[07:17] 8. Client Review Portal** (01:13)
- **[08:30] 9. Final Tips & Workflow Best Practices** (00:58)

---

## 1. Introduction to BriefReady (00:00)

**[00:00]** Welcome to BriefReady. Freelancers and small teams often start projects from informal client messages, emails, and chat threads that mix clear requirements with vague wording, hidden assumptions, and unresolved scope decisions.

**[00:17]** Simply asking an AI model to rewrite a message into a document leaves critical gaps undetected. BriefReady solves this with an evidence-first, five-stage scoping workflow: Analyse, Clarify, Decide, Assess, and Deliver.

**[00:34]** Every extracted requirement links back to verbatim client wording, client confirmations are enforced with strict guardrails, scope readiness is measured deterministically, and clients can review approved snapshots through scoped review links.

## 2. Project Library (00:51)

**[00:51]** Chapter two: Project Library. Signing into BriefReady opens your Project Library. Here you can create a new project, search or filter active, attention-needed, and archived workspaces, or reopen an existing project immediately without consuming any AI quota.

**[01:12]** If you want to explore with zero setup or AI calls, Create Example Project generates an illustrative sample workspace deterministically in PostgreSQL.

**[01:24]** Under Project Tools, you can also import a client brief document, restore a portable dot-briefready-dot-json backup, or bring previously saved browser-local projects into authenticated cloud storage so your work stays synchronized across devices.

## 3. Stage 1 — Analyse (01:43)

**[01:43]** Chapter three: Stage one, Analyse. In the Request Workspace, paste a raw client message or import a text, markdown, Word, or text-based PDF file. Here we load a synthetic e-commerce and booking portal request containing explicit features alongside unclear timing and conflicting payment rules.

**[02:06]** Once the server health check confirms readiness, running the analysis produces structured extraction and deterministic intelligence checks, moving into the Intelligence Dashboard.

**[02:19]** In the dashboard, requirements are classified as Confirmed, Unclear, or Missing. Clicking any requirement highlights its exact verbatim evidence quotation inside the original client message, proving what the client actually wrote.

**[02:36]** Switch to Contradictions and Decisions tabs to inspect detected scope conflicts, vague phrases, missing domain decisions, and explicit requirement dependencies before writing a line of code.

## 4. Stage 2 — Clarify (02:50)

**[02:50]** Chapter four: Stage two, Clarify. In the Clarifications Workspace, BriefReady organizes missing information and ambiguous wording into priority-ranked questions for your client.

**[03:05]** You can keep internal developer estimation notes separate from client-facing wording, copy ready-to-send clarification questions, or review optional AI-suggested answer phrasings.

**[03:18]** Crucially, selecting a suggested option only populates a draft. Requirements remain separate from confirmed scope until you record an explicit client response, keeping unresolved matters transparent.

## 5. Stage 3 — Decide (03:34)

**[03:34]** Chapter five: Stage three, Decide. Every open clarification or conflict feeds into the accountable Decision Ledger with six lifecycle states: Unresolved, Question Prepared, Awaiting Client, Confirmed, Rejected, and Deferred.

**[03:53]** BriefReady enforces strict integrity guardrails. Attempting to mark a decision Confirmed with an empty client response is blocked immediately—AI suggestions can never auto-confirm client agreement.

**[04:07]** When you enter an actual client reply and confirm the decision, BriefReady preserves the original verbatim evidence quotation, timestamps the transition in the chronological Decision History, and updates linked risks and brief sections deterministically.

**[04:24]** Remember: even when an upstream change flags a confirmed decision for re-approval, an internal team review acknowledgement logs your review without ever replacing explicit client confirmation.

## 6. Stage 4 — Assess (04:38)

**[04:38]** Chapter six: Stage four, Assess. Here the Scope Readiness Meter scores specification completeness from zero to one hundred across four transparent deterministic dimensions: Scope Clarity at thirty-five percent, Decision Completeness at thirty percent, Dependency Resolution at twenty percent, and Delivery Definition at fifteen percent.

**[05:03]** High-severity open blockers cap the overall readiness classification so a project with unresolved scope risks cannot look falsely ready. Below the risk list sits Requirement Traceability and Scope Impact.

**[05:18]** The Traceability tab connects requirements to evidence, decisions, risks, and deliverables. Unapproved candidate links remain clearly labeled as suggestions and do not count as confirmed scope until you click Approve Link.

**[05:35]** In the Simulate Change tab, propose an actual requirement revision to preview direct and transitive ripple paths across linked decisions and deliverables. Note that Affected Workload sums existing deliverable estimates—it is never claimed as automatic rework hours, and unestimated items stay marked unknown rather than zero.

**[05:57]** Previews never mutate project state. Only after ticking the confirmation box and clicking Confirm and Apply Scope Change does BriefReady update the requirement, append an entry to Change History, and flag touched confirmed decisions for client re-approval.

## 7. Stage 5 — Deliver (06:15)

**[06:15]** Chapter seven: Stage five, Deliver. Open the Editable Project Brief to review client-confirmed scope alongside clearly marked unresolved items.

**[06:27]** Manual section edits, custom checklist items, completion checkmarks, and hour estimates are protected across future deterministic brief rebuilds, with conflict review prompts if new decisions touch edited paragraphs.

**[06:43]** You can export the brief or complete project report as Markdown, plain text, Word docx, or PDF print, or download a portable dot-briefready-dot-json backup at any time.

**[06:56]** To share with your client, click Share for review. Preview exactly which requirements, deliverables, and decisions are included—internal notes, risk internals, and account details remain excluded—then create a scoped fourteen-day review link and copy the one-time fragment URL.

## 8. Client Review Portal (07:17)

**[07:17]** Chapter eight: Client Review Portal. Your client opens the shared link in a separate browser without creating an account. The raw capability token is extracted immediately and scrubbed from the visible address bar.

**[07:32]** The client sees only the frozen, allowlisted scope snapshot with zero internal notes or risk scores. They can Approve Scope, Request Changes with a required explanation, or submit a Comment targeted to a specific decision.

**[07:49]** Notice two important safeguards. First, the portal is a recorded review workflow, not a legally binding electronic signature. Second, approving the overall snapshot confirms only that snapshot version—it does not approve newer workspace edits or automatically confirm every individual Decision Ledger entry.

**[08:12]** Back in your workspace on any device, refreshing the Share panel displays the persisted client feedback. For decision-targeted responses, click Record into Decision Ledger to explicitly apply the client's reply with snapshot hash provenance.

## 9. Final Tips & Workflow Best Practices (08:30)

**[08:30]** Chapter nine: Final tips. Keep your workspace saved to cloud storage so you can create links on a laptop and review client replies from any device, while downloading portable dot-briefready-dot-json backups before major scope revisions.

**[08:48]** If a review link is misplaced or needs an updated scope, revoke it immediately or issue a replacement link. Revoked and expired links stop accepting responses right away.

**[09:01]** Avoid two common scoping mistakes: never treat AI-generated suggestions as client decisions, and always check Stage four Readiness and Stage two Clarifications before sending a final agreement. Follow the five stages in order—Analyse, Clarify, Decide, Assess, and Deliver—and you can open this floating tutorial anytime you need a refresher. Thanks for watching.
