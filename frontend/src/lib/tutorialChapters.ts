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
export const TUTORIAL_DURATION_SECONDS = 432.04;

export const TUTORIAL_CHAPTERS: TutorialChapter[] = [
  {
    "id": "ch1",
    "number": 1,
    "title": "Local Demo Setup & Original Brief",
    "startSeconds": 0.0,
    "endSeconds": 49.49,
    "timestampLabel": "00:00",
    "durationLabel": "00:49",
    "description": "Signing into the local BriefReady walkthrough workspace, reviewing the LOCAL DEMO notice, and inspecting Revision 1 of the pre-seeded demo project.",
    "cues": [
      {
        "id": "c1_1",
        "startSeconds": 0.0,
        "timestampLabel": "00:00",
        "text": "Welcome to the updated BriefReady walkthrough. We are running BriefReady locally on localhost port three thousand in Local Demo mode, which you can see clearly in the header badge, status bar, and top disclosure strip."
      },
      {
        "id": "c1_2",
        "startSeconds": 15.63,
        "timestampLabel": "00:16",
        "text": "In this local demonstration environment, cloud storage uses an in-memory project store rather than PostgreSQL, and client feedback decomposition and draft brief generation use deterministic demo responses rather than live Google Gemini."
      },
      {
        "id": "c1_3",
        "startSeconds": 32.44,
        "timestampLabel": "00:32",
        "text": "After signing in to the Project Library, we open our pre-seeded demonstration workspace, Meridian Physiotherapy Portal, and inspect Stage five, Project Brief, alongside Revision one, Initial Approved Revision."
      }
    ]
  },
  {
    "id": "ch2",
    "number": 2,
    "title": "Editing the Project Brief & Deliverables",
    "startSeconds": 49.49,
    "endSeconds": 78.96,
    "timestampLabel": "00:49",
    "durationLabel": "00:29",
    "description": "Reviewing and editing the project brief sections and deliverables checklist while protecting manual changes.",
    "cues": [
      {
        "id": "c2_1",
        "startSeconds": 49.49,
        "timestampLabel": "00:49",
        "text": "Chapter two: Project Brief and Deliverables. Here in Stage five, the generated brief keeps client-confirmed scope cleanly separated from unresolved items marked to be confirmed."
      },
      {
        "id": "c2_2",
        "startSeconds": 63.25,
        "timestampLabel": "01:03",
        "text": "You can refine brief sections like Project Overview and Constraints, update deliverable hour estimates, or add custom deliverables. Manual edits and checklist checkmarks are preserved across future rebuilds."
      }
    ]
  },
  {
    "id": "ch3",
    "number": 3,
    "title": "Requirements, Clarifications & Decision Ledger",
    "startSeconds": 78.96,
    "endSeconds": 130.38,
    "timestampLabel": "01:19",
    "durationLabel": "00:51",
    "description": "Verifying verbatim client quotes, prioritizing clarification questions, and governing decisions with confirmation guardrails.",
    "cues": [
      {
        "id": "c3_1",
        "startSeconds": 78.96,
        "timestampLabel": "01:19",
        "text": "Chapter three: Requirements, Clarifications, and the Decision Ledger. In Stage one, Analyse and Review, clicking any requirement highlights its exact verbatim evidence phrase inside the original client request, alongside detected contradictions and missing decisions."
      },
      {
        "id": "c3_2",
        "startSeconds": 98.86,
        "timestampLabel": "01:39",
        "text": "In Stage two, Clarifications, missing information and ambiguous wording become prioritized client questions, keeping internal developer notes separate from client-facing wording."
      },
      {
        "id": "c3_3",
        "startSeconds": 112.45,
        "timestampLabel": "01:52",
        "text": "Stage three, Decision Ledger, tracks every scope decision across six explicit states. Notice the confirmation guardrail: attempting to mark an unresolved decision Confirmed without actual client confirmation text is blocked immediately."
      }
    ]
  },
  {
    "id": "ch4",
    "number": 4,
    "title": "Scope Risk & Readiness Analysis",
    "startSeconds": 130.38,
    "endSeconds": 171.09,
    "timestampLabel": "02:10",
    "durationLabel": "00:41",
    "description": "Evaluating deterministic 0–100 completeness weights, high-severity blocker caps, traceability approvals, and scope impact previews.",
    "cues": [
      {
        "id": "c4_1",
        "startSeconds": 130.38,
        "timestampLabel": "02:10",
        "text": "Chapter four: Stage four, Scope Risk and Readiness. BriefReady calculates a transparent deterministic score from zero to one hundred across Scope Clarity at thirty-five percent, Decision Completeness at thirty percent, Dependency Resolution at twenty percent, and Delivery Definition at fifteen percent."
      },
      {
        "id": "c4_2",
        "startSeconds": 153.15,
        "timestampLabel": "02:33",
        "text": "Open high-severity blockers cap readiness so unresolved risks cannot look falsely ready. Below the risk register, Requirement Traceability and Scope Impact let you approve requirement-to-deliverable links and simulate ripple effects before modifying scope."
      }
    ]
  },
  {
    "id": "ch5",
    "number": 5,
    "title": "Sharing a Scoped Client Review Link",
    "startSeconds": 171.09,
    "endSeconds": 205.66,
    "timestampLabel": "02:51",
    "durationLabel": "00:35",
    "description": "Previewing the allowlisted snapshot and generating a scoped one-time client review fragment URL.",
    "cues": [
      {
        "id": "c5_1",
        "startSeconds": 171.09,
        "timestampLabel": "02:51",
        "text": "Chapter five: Sharing a Client Review Link. Back in Stage five, Project Brief, click Share for review. Before sending anything, Preview Client View shows the exact frozen allowlisted snapshot your client will see—internal developer notes and risk internals remain excluded."
      },
      {
        "id": "c5_2",
        "startSeconds": 192.53,
        "timestampLabel": "03:13",
        "text": "Clicking Create Review Link issues a scoped fourteen-day review URL carrying the capability token in the fragment hash, backed by a SHA-two-fifty-six token hash in project storage."
      }
    ]
  },
  {
    "id": "ch6",
    "number": 6,
    "title": "Submitting Client Feedback via Review Portal",
    "startSeconds": 205.66,
    "endSeconds": 242.92,
    "timestampLabel": "03:26",
    "durationLabel": "00:37",
    "description": "Opening the review link in a separate unauthenticated browser context and submitting multi-point change requests.",
    "cues": [
      {
        "id": "c6_1",
        "startSeconds": 205.66,
        "timestampLabel": "03:26",
        "text": "Chapter six: Submitting Client Feedback. Opening the review link in a separate unauthenticated browser context immediately extracts and scrubs the raw token from the address bar while displaying only the frozen version-one snapshot."
      },
      {
        "id": "c6_2",
        "startSeconds": 221.98,
        "timestampLabel": "03:42",
        "text": "Our client reviewer, Doctor Maya Lin, chooses Request changes and enters a four-point comment requesting a CSV appointment export, moving launch to June thirty, keeping mobile browser support unchanged, and adding automated WhatsApp reminders, then submits the response cleanly."
      }
    ]
  },
  {
    "id": "ch7",
    "number": 7,
    "title": "Analysing Client Feedback",
    "startSeconds": 242.92,
    "endSeconds": 280.01,
    "timestampLabel": "04:03",
    "durationLabel": "00:37",
    "description": "Returning to the owner workspace, loading submitted client responses, and extracting quote-verified atomic proposals.",
    "cues": [
      {
        "id": "c7_1",
        "startSeconds": 242.92,
        "timestampLabel": "04:03",
        "text": "Chapter seven: Analysing Feedback in the Owner Workspace. Back on Stage five, clicking Refresh Status loads the persisted client response into Client Feedback Intelligence."
      },
      {
        "id": "c7_2",
        "startSeconds": 256.69,
        "timestampLabel": "04:17",
        "text": "We select the submission, acknowledge the AI disclosure, and explicitly click Analyse Feedback. In this Local Demo environment, the deterministic demo analyzer decomposes the multi-point comment into four atomic change proposals, each anchored to its verified verbatim quote and side-by-side source comment provenance."
      }
    ]
  },
  {
    "id": "ch8",
    "number": 8,
    "title": "Triaging Proposals & Guardrail Distinction",
    "startSeconds": 280.01,
    "endSeconds": 321.49,
    "timestampLabel": "04:40",
    "durationLabel": "00:41",
    "description": "Accepting, editing, and rejecting individual proposals while clarifying that proposal acceptance does not confirm a Decision Ledger entry.",
    "cues": [
      {
        "id": "c8_1",
        "startSeconds": 280.01,
        "timestampLabel": "04:40",
        "text": "Chapter eight: Proposal Triage. Now the project owner reviews each suggestion individually: we accept the CSV export deliverable, edit the launch timeline proposal to clarify our June thirty milestone target, accept the mobile no-change confirmation, and reject the automated WhatsApp reminder expansion."
      },
      {
        "id": "c8_2",
        "startSeconds": 303.49,
        "timestampLabel": "05:03",
        "text": "Important guardrail: accepting a proposal in Feedback Intelligence only stages it for a draft brief update—accepting a proposal does not itself mean the client confirmed a formal Decision Ledger decision, which still requires recorded client confirmation wording."
      }
    ]
  },
  {
    "id": "ch9",
    "number": 9,
    "title": "Generating an Updated Brief Draft Safely",
    "startSeconds": 321.49,
    "endSeconds": 348.88,
    "timestampLabel": "05:21",
    "durationLabel": "00:27",
    "description": "Generating Draft Revision 2 without silently overwriting the active approved project brief.",
    "cues": [
      {
        "id": "c9_1",
        "startSeconds": 321.49,
        "timestampLabel": "05:21",
        "text": "Chapter nine: Safe Draft Generation. Confirming processing and clicking Generate Updated Brief Draft computes bounded scope deltas against our saved working state and saves the result as Draft Revision two, Pending Owner Approval."
      },
      {
        "id": "c9_2",
        "startSeconds": 338.33,
        "timestampLabel": "05:38",
        "text": "Notice that our existing approved brief overview and workspace remain completely untouched and were never silently overwritten while this draft waits for review."
      }
    ]
  },
  {
    "id": "ch10",
    "number": 10,
    "title": "Revision Comparison & Proposal Provenance",
    "startSeconds": 348.88,
    "endSeconds": 390.03,
    "timestampLabel": "05:49",
    "durationLabel": "00:41",
    "description": "Inspecting side-by-side brief diffs, readiness deltas, applied vs skipped proposals, and verbatim client quotes.",
    "cues": [
      {
        "id": "c10_1",
        "startSeconds": 348.88,
        "timestampLabel": "05:49",
        "text": "Chapter ten: Revision Comparison and Provenance. Clicking Review Changes and Approve opens the Revision Comparison dialog showing exact baseline-versus-draft differences, including the deterministic readiness change from fifty-four to fifty-eight and the added CSV export requirement and deliverable."
      },
      {
        "id": "c10_2",
        "startSeconds": 369.59,
        "timestampLabel": "06:10",
        "text": "Scrolling down reveals complete Feedback Proposal Provenance: both the accepted CSV export and owner-edited launch target appear as Applied Proposals with verified client quotes, while the unchanged mobile confirmation is transparently listed under Skipped Proposals with code NO APPLIED DELTA."
      }
    ]
  },
  {
    "id": "ch11",
    "number": 11,
    "title": "Approving Revisions, History & Restoration",
    "startSeconds": 390.03,
    "endSeconds": 432.04,
    "timestampLabel": "06:30",
    "durationLabel": "00:42",
    "description": "Approving Draft Revision 2, reviewing immutable history, restoring Revision 1 safely as Revision 3, and keeping all prior revisions intact.",
    "cues": [
      {
        "id": "c11_1",
        "startSeconds": 390.03,
        "timestampLabel": "06:30",
        "text": "Chapter eleven: Approval, History, and Restoration. Satisfied with the comparison, we click Approve Draft and Make Current, locking Revision two as an immutable approved milestone and updating the brief and readiness score."
      },
      {
        "id": "c11_2",
        "startSeconds": 406.4,
        "timestampLabel": "06:46",
        "text": "In Immutable Revision History, both Revision one and Revision two remain preserved permanently. Clicking Restore on Revision one safely creates Revision three, Restored from Revision one, without erasing any previous milestone."
      },
      {
        "id": "c11_3",
        "startSeconds": 423.19,
        "timestampLabel": "07:03",
        "text": "That completes the end-to-end BriefReady scoping and client feedback revision workflow. Thanks for watching."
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
