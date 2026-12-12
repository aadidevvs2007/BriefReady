export interface TutorialTranscriptCue {
  id: string;
  startSeconds: number;
  timestampLabel: string;
  text: string;
}

export interface TutorialChapter {
  id: string;
  number: number;
  title: string;
  startSeconds: number;
  endSeconds: number;
  timestampLabel: string;
  durationLabel: string;
  description: string;
  cues: TutorialTranscriptCue[];
}

export const TUTORIAL_VIDEO_SRC = "/tutorial/briefready-walkthrough.mp4";
export const TUTORIAL_CAPTIONS_SRC = "/tutorial/captions.vtt";
export const TUTORIAL_CHAPTERS_SRC = "/tutorial/chapters.vtt";
export const TUTORIAL_TRANSCRIPT_SRC = "/tutorial/transcript.md";
export const TUTORIAL_DURATION_SECONDS = 567.93;

export const TUTORIAL_CHAPTERS: TutorialChapter[] = [
  {
    "id": "ch1",
    "number": 1,
    "title": "Introduction to BriefReady",
    "startSeconds": 0.0,
    "endSeconds": 51.03,
    "timestampLabel": "00:00",
    "durationLabel": "00:51",
    "description": "Why informal client requests cause scope disputes and how BriefReady structures scoping across five evidence-backed stages.",
    "cues": [
      {
        "id": "c1_1",
        "startSeconds": 0.0,
        "timestampLabel": "00:00",
        "text": "Welcome to BriefReady. Freelancers and small teams often start projects from informal client messages, emails, and chat threads that mix clear requirements with vague wording, hidden assumptions, and unresolved scope decisions."
      },
      {
        "id": "c1_2",
        "startSeconds": 16.94,
        "timestampLabel": "00:17",
        "text": "Simply asking an AI model to rewrite a message into a document leaves critical gaps undetected. BriefReady solves this with an evidence-first, five-stage scoping workflow: Analyse, Clarify, Decide, Assess, and Deliver."
      },
      {
        "id": "c1_3",
        "startSeconds": 33.97,
        "timestampLabel": "00:34",
        "text": "Every extracted requirement links back to verbatim client wording, client confirmations are enforced with strict guardrails, scope readiness is measured deterministically, and clients can review approved snapshots through scoped review links."
      }
    ]
  },
  {
    "id": "ch2",
    "number": 2,
    "title": "Project Library",
    "startSeconds": 51.03,
    "endSeconds": 102.79,
    "timestampLabel": "00:51",
    "durationLabel": "00:52",
    "description": "Searching, filtering, restoring saved projects, Project Tools imports/backups, and creating sample workspaces without spending AI quota.",
    "cues": [
      {
        "id": "c2_1",
        "startSeconds": 51.03,
        "timestampLabel": "00:51",
        "text": "Chapter two: Project Library. Signing into BriefReady opens your Project Library. Here you can create a new project, search or filter active, attention-needed, and archived workspaces, or reopen an existing project immediately without consuming any AI quota."
      },
      {
        "id": "c2_2",
        "startSeconds": 72.27,
        "timestampLabel": "01:12",
        "text": "If you want to explore with zero setup or AI calls, Create Example Project generates an illustrative sample workspace deterministically in PostgreSQL."
      },
      {
        "id": "c2_3",
        "startSeconds": 84.06,
        "timestampLabel": "01:24",
        "text": "Under Project Tools, you can also import a client brief document, restore a portable dot-briefready-dot-json backup, or bring previously saved browser-local projects into authenticated cloud storage so your work stays synchronized across devices."
      }
    ]
  },
  {
    "id": "ch3",
    "number": 3,
    "title": "Stage 1 — Analyse",
    "startSeconds": 102.79,
    "endSeconds": 170.3,
    "timestampLabel": "01:43",
    "durationLabel": "01:08",
    "description": "Submitting a request for Gemini extraction, highlighting verbatim evidence, and inspecting requirements, contradictions, and open decisions.",
    "cues": [
      {
        "id": "c3_1",
        "startSeconds": 102.79,
        "timestampLabel": "01:43",
        "text": "Chapter three: Stage one, Analyse. In the Request Workspace, paste a raw client message or import a text, markdown, Word, or text-based PDF file. Here we load a synthetic e-commerce and booking portal request containing explicit features alongside unclear timing and conflicting payment rules."
      },
      {
        "id": "c3_2",
        "startSeconds": 126.27,
        "timestampLabel": "02:06",
        "text": "Once the server health check confirms readiness, running the analysis produces structured extraction and deterministic intelligence checks, moving into the Intelligence Dashboard."
      },
      {
        "id": "c3_3",
        "startSeconds": 138.63,
        "timestampLabel": "02:19",
        "text": "In the dashboard, requirements are classified as Confirmed, Unclear, or Missing. Clicking any requirement highlights its exact verbatim evidence quotation inside the original client message, proving what the client actually wrote."
      },
      {
        "id": "c3_4",
        "startSeconds": 156.01,
        "timestampLabel": "02:36",
        "text": "Switch to Contradictions and Decisions tabs to inspect detected scope conflicts, vague phrases, missing domain decisions, and explicit requirement dependencies before writing a line of code."
      }
    ]
  },
  {
    "id": "ch4",
    "number": 4,
    "title": "Stage 2 — Clarify",
    "startSeconds": 170.3,
    "endSeconds": 213.68,
    "timestampLabel": "02:50",
    "durationLabel": "00:43",
    "description": "Prioritizing missing information, separating internal developer notes, and drafting optional clarification answers safely.",
    "cues": [
      {
        "id": "c4_1",
        "startSeconds": 170.3,
        "timestampLabel": "02:50",
        "text": "Chapter four: Stage two, Clarify. In the Clarifications Workspace, BriefReady organizes missing information and ambiguous wording into priority-ranked questions for your client."
      },
      {
        "id": "c4_2",
        "startSeconds": 184.95,
        "timestampLabel": "03:05",
        "text": "You can keep internal developer estimation notes separate from client-facing wording, copy ready-to-send clarification questions, or review optional AI-suggested answer phrasings."
      },
      {
        "id": "c4_3",
        "startSeconds": 198.15,
        "timestampLabel": "03:18",
        "text": "Crucially, selecting a suggested option only populates a draft. Requirements remain separate from confirmed scope until you record an explicit client response, keeping unresolved matters transparent."
      }
    ]
  },
  {
    "id": "ch5",
    "number": 5,
    "title": "Stage 3 — Decide",
    "startSeconds": 213.68,
    "endSeconds": 277.89,
    "timestampLabel": "03:34",
    "durationLabel": "01:04",
    "description": "Using the six Decision Ledger states, client-response confirmation guardrails, chronological history, and re-approval controls.",
    "cues": [
      {
        "id": "c5_1",
        "startSeconds": 213.68,
        "timestampLabel": "03:34",
        "text": "Chapter five: Stage three, Decide. Every open clarification or conflict feeds into the accountable Decision Ledger with six lifecycle states: Unresolved, Question Prepared, Awaiting Client, Confirmed, Rejected, and Deferred."
      },
      {
        "id": "c5_2",
        "startSeconds": 233.15,
        "timestampLabel": "03:53",
        "text": "BriefReady enforces strict integrity guardrails. Attempting to mark a decision Confirmed with an empty client response is blocked immediately—AI suggestions can never auto-confirm client agreement."
      },
      {
        "id": "c5_3",
        "startSeconds": 247.08,
        "timestampLabel": "04:07",
        "text": "When you enter an actual client reply and confirm the decision, BriefReady preserves the original verbatim evidence quotation, timestamps the transition in the chronological Decision History, and updates linked risks and brief sections deterministically."
      },
      {
        "id": "c5_4",
        "startSeconds": 264.2,
        "timestampLabel": "04:24",
        "text": "Remember: even when an upstream change flags a confirmed decision for re-approval, an internal team review acknowledgement logs your review without ever replacing explicit client confirmation."
      }
    ]
  },
  {
    "id": "ch6",
    "number": 6,
    "title": "Stage 4 — Assess",
    "startSeconds": 277.89,
    "endSeconds": 375.11,
    "timestampLabel": "04:38",
    "durationLabel": "01:37",
    "description": "Understanding the deterministic 0–100 Readiness Gauge, blocker caps, Requirement Traceability approvals, Scope Impact preview, and Change History.",
    "cues": [
      {
        "id": "c6_1",
        "startSeconds": 277.89,
        "timestampLabel": "04:38",
        "text": "Chapter six: Stage four, Assess. Here the Scope Readiness Meter scores specification completeness from zero to one hundred across four transparent deterministic dimensions: Scope Clarity at thirty-five percent, Decision Completeness at thirty percent, Dependency Resolution at twenty percent, and Delivery Definition at fifteen percent."
      },
      {
        "id": "c6_2",
        "startSeconds": 303.39,
        "timestampLabel": "05:03",
        "text": "High-severity open blockers cap the overall readiness classification so a project with unresolved scope risks cannot look falsely ready. Below the risk list sits Requirement Traceability and Scope Impact."
      },
      {
        "id": "c6_3",
        "startSeconds": 318.07,
        "timestampLabel": "05:18",
        "text": "The Traceability tab connects requirements to evidence, decisions, risks, and deliverables. Unapproved candidate links remain clearly labeled as suggestions and do not count as confirmed scope until you click Approve Link."
      },
      {
        "id": "c6_4",
        "startSeconds": 334.84,
        "timestampLabel": "05:35",
        "text": "In the Simulate Change tab, propose an actual requirement revision to preview direct and transitive ripple paths across linked decisions and deliverables. Note that Affected Workload sums existing deliverable estimates—it is never claimed as automatic rework hours, and unestimated items stay marked unknown rather than zero."
      },
      {
        "id": "c6_5",
        "startSeconds": 356.67,
        "timestampLabel": "05:57",
        "text": "Previews never mutate project state. Only after ticking the confirmation box and clicking Confirm and Apply Scope Change does BriefReady update the requirement, append an entry to Change History, and flag touched confirmed decisions for client re-approval."
      }
    ]
  },
  {
    "id": "ch7",
    "number": 7,
    "title": "Stage 5 — Deliver",
    "startSeconds": 375.11,
    "endSeconds": 436.78,
    "timestampLabel": "06:15",
    "durationLabel": "01:02",
    "description": "Editing the project brief with rebuild-protection, managing deliverables, exporting Markdown/DOCX/PDF/backups, and creating scoped review links.",
    "cues": [
      {
        "id": "c7_1",
        "startSeconds": 375.11,
        "timestampLabel": "06:15",
        "text": "Chapter seven: Stage five, Deliver. Open the Editable Project Brief to review client-confirmed scope alongside clearly marked unresolved items."
      },
      {
        "id": "c7_2",
        "startSeconds": 387.23,
        "timestampLabel": "06:27",
        "text": "Manual section edits, custom checklist items, completion checkmarks, and hour estimates are protected across future deterministic brief rebuilds, with conflict review prompts if new decisions touch edited paragraphs."
      },
      {
        "id": "c7_3",
        "startSeconds": 402.9,
        "timestampLabel": "06:43",
        "text": "You can export the brief or complete project report as Markdown, plain text, Word docx, or PDF print, or download a portable dot-briefready-dot-json backup at any time."
      },
      {
        "id": "c7_4",
        "startSeconds": 416.4,
        "timestampLabel": "06:56",
        "text": "To share with your client, click Share for review. Preview exactly which requirements, deliverables, and decisions are included—internal notes, risk internals, and account details remain excluded—then create a scoped fourteen-day review link and copy the one-time fragment URL."
      }
    ]
  },
  {
    "id": "ch8",
    "number": 8,
    "title": "Client Review Portal",
    "startSeconds": 436.78,
    "endSeconds": 510.13,
    "timestampLabel": "07:17",
    "durationLabel": "01:13",
    "description": "How clients review frozen scope snapshots safely without an account, and how owners record targeted replies into the Decision Ledger.",
    "cues": [
      {
        "id": "c8_1",
        "startSeconds": 436.78,
        "timestampLabel": "07:17",
        "text": "Chapter eight: Client Review Portal. Your client opens the shared link in a separate browser without creating an account. The raw capability token is extracted immediately and scrubbed from the visible address bar."
      },
      {
        "id": "c8_2",
        "startSeconds": 452.31,
        "timestampLabel": "07:32",
        "text": "The client sees only the frozen, allowlisted scope snapshot with zero internal notes or risk scores. They can Approve Scope, Request Changes with a required explanation, or submit a Comment targeted to a specific decision."
      },
      {
        "id": "c8_3",
        "startSeconds": 469.23,
        "timestampLabel": "07:49",
        "text": "Notice two important safeguards. First, the portal is a recorded review workflow, not a legally binding electronic signature. Second, approving the overall snapshot confirms only that snapshot version—it does not approve newer workspace edits or automatically confirm every individual Decision Ledger entry."
      },
      {
        "id": "c8_4",
        "startSeconds": 492.42,
        "timestampLabel": "08:12",
        "text": "Back in your workspace on any device, refreshing the Share panel displays the persisted client feedback. For decision-targeted responses, click Record into Decision Ledger to explicitly apply the client's reply with snapshot hash provenance."
      }
    ]
  },
  {
    "id": "ch9",
    "number": 9,
    "title": "Final Tips & Workflow Best Practices",
    "startSeconds": 510.13,
    "endSeconds": 567.93,
    "timestampLabel": "08:30",
    "durationLabel": "00:58",
    "description": "Practical habits for keeping cloud workspaces backed up, communicating readiness honestly, and reviewing AI assistance responsibly.",
    "cues": [
      {
        "id": "c9_1",
        "startSeconds": 510.13,
        "timestampLabel": "08:30",
        "text": "Chapter nine: Final tips. Keep your workspace saved to cloud storage so you can create links on a laptop and review client replies from any device, while downloading portable dot-briefready-dot-json backups before major scope revisions."
      },
      {
        "id": "c9_2",
        "startSeconds": 528.3,
        "timestampLabel": "08:48",
        "text": "If a review link is misplaced or needs an updated scope, revoke it immediately or issue a replacement link. Revoked and expired links stop accepting responses right away."
      },
      {
        "id": "c9_3",
        "startSeconds": 541.02,
        "timestampLabel": "09:01",
        "text": "Avoid two common scoping mistakes: never treat AI-generated suggestions as client decisions, and always check Stage four Readiness and Stage two Clarifications before sending a final agreement. Follow the five stages in order—Analyse, Clarify, Decide, Assess, and Deliver—and you can open this floating tutorial anytime you need a refresher. Thanks for watching."
      }
    ]
  }
];

export function getActiveTutorialChapter(
  currentTimeSeconds: number
): TutorialChapter {
  for (let i = TUTORIAL_CHAPTERS.length - 1; i >= 0; i -= 1) {
    if (currentTimeSeconds >= TUTORIAL_CHAPTERS[i].startSeconds) {
      return TUTORIAL_CHAPTERS[i];
    }
  }
  return TUTORIAL_CHAPTERS[0];
}
