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

export const TUTORIAL_VIDEO_SRC = "/tutorial/briefready-walkthrough-v3.mp4";
export const TUTORIAL_CAPTIONS_SRC = "/tutorial/captions.vtt";
export const TUTORIAL_CHAPTERS_SRC = "/tutorial/chapters.vtt";
export const TUTORIAL_TRANSCRIPT_SRC = "/tutorial/transcript.md";
export const TUTORIAL_THUMBNAIL_SRC = "/tutorial/thumbnail.png";
export const TUTORIAL_DURATION_SECONDS = 359.88;

export const TUTORIAL_CHAPTERS: TutorialChapter[] = [
  {
    "id": "ch1",
    "number": 1,
    "title": "Introduction & Project Creation",
    "startSeconds": 0.0,
    "endSeconds": 47.28,
    "timestampLabel": "00:00",
    "durationLabel": "00:47",
    "description": "Launching BriefReady in Local Demo mode, signing in, creating a clinic website project, and inspecting initial analysis.",
    "cues": [
      {
        "id": "c1_1",
        "startSeconds": 0.0,
        "timestampLabel": "00:00",
        "text": "Welcome to BriefReady version three. BriefReady turns messy, informal client requests into verified requirements, governed decisions, and auditable project briefs."
      },
      {
        "id": "c1_2",
        "startSeconds": 12.0,
        "timestampLabel": "00:12",
        "text": "We are running completely offline in Local Demo mode on localhost, using an in-memory project store and deterministic demo responders with zero live Gemini calls."
      },
      {
        "id": "c1_3",
        "startSeconds": 23.08,
        "timestampLabel": "00:23",
        "text": "After signing in to the Project Library, we start a new workspace for Meridian Physiotherapy Clinic, enter the client request, confirm processing, and run analysis."
      },
      {
        "id": "c1_4",
        "startSeconds": 35.37,
        "timestampLabel": "00:35",
        "text": "Stage one immediately separates confirmed scope like responsive pages and services overview from unclear scope like online booking, online payments, and urgent ASAP timing."
      }
    ]
  },
  {
    "id": "ch2",
    "number": 2,
    "title": "Evidence, Clarifications & Decision Ledger",
    "startSeconds": 47.28,
    "endSeconds": 90.6,
    "timestampLabel": "00:47",
    "durationLabel": "00:43",
    "description": "Verifying exact verbatim quotes, authoring client questions, and enforcing the Decision Ledger confirmation gate.",
    "cues": [
      {
        "id": "c2_1",
        "startSeconds": 47.28,
        "timestampLabel": "00:47",
        "text": "Switching to the Evidence tab highlights the exact verbatim substring behind each extracted requirement in the original request\u2014never paraphrased or invented."
      },
      {
        "id": "c2_2",
        "startSeconds": 57.22,
        "timestampLabel": "00:57",
        "text": "In Stage two, Clarifications turns missing details and vague phrases into prioritised client questions while keeping internal developer notes isolated."
      },
      {
        "id": "c2_3",
        "startSeconds": 67.49,
        "timestampLabel": "01:07",
        "text": "Stage three is the Decision Ledger. Notice the confirmation guardrail: trying to mark a decision Confirmed without written client confirmation text is rejected immediately."
      },
      {
        "id": "c2_4",
        "startSeconds": 79.25,
        "timestampLabel": "01:19",
        "text": "Once real client direction is recorded, we explicitly confirm the resolved decision while keeping branding, booking rules, and payment gateway questions open."
      }
    ]
  },
  {
    "id": "ch3",
    "number": 3,
    "title": "Scope Risk, Readiness & Traceability",
    "startSeconds": 90.6,
    "endSeconds": 126.01,
    "timestampLabel": "01:31",
    "durationLabel": "00:35",
    "description": "Inspecting weighted deterministic 0\u2013100 readiness scoring, blocker caps, approved traceability links, and scope impact previews.",
    "cues": [
      {
        "id": "c3_1",
        "startSeconds": 90.6,
        "timestampLabel": "01:31",
        "text": "Stage four computes deterministic Readiness from zero to one hundred across Scope Clarity at thirty-five percent, Decision Completeness at thirty, Dependencies at twenty, and Delivery at fifteen."
      },
      {
        "id": "c3_2",
        "startSeconds": 103.93,
        "timestampLabel": "01:44",
        "text": "Open blockers cap readiness automatically. Below, Requirement Traceability links requirements, risks, and deliverables so you can approve dependencies cleanly."
      },
      {
        "id": "c3_3",
        "startSeconds": 115.97,
        "timestampLabel": "01:56",
        "text": "Before changing agreed scope, the Scope Impact Simulator traces downstream deliverables and lets you cancel safely without mutating the baseline."
      }
    ]
  },
  {
    "id": "ch4",
    "number": 4,
    "title": "Editable Brief, Deliverables & Manual Protection",
    "startSeconds": 126.01,
    "endSeconds": 149.59,
    "timestampLabel": "02:06",
    "durationLabel": "00:24",
    "description": "Customizing brief overview text, deliverable hour estimates, custom checklist items, and saving Revision 1.",
    "cues": [
      {
        "id": "c4_1",
        "startSeconds": 126.01,
        "timestampLabel": "02:06",
        "text": "In Stage five, the Project Brief separates confirmed scope from open questions marked To be confirmed. Owners can edit overview sections cleanly."
      },
      {
        "id": "c4_2",
        "startSeconds": 136.52,
        "timestampLabel": "02:17",
        "text": "We also refine deliverable hour estimates, add a custom deliverable, and save cloud Revision one. Manual edits and checklist selections stay protected across future updates."
      }
    ]
  },
  {
    "id": "ch5",
    "number": 5,
    "title": "Client Review Link & Frozen Snapshot",
    "startSeconds": 149.59,
    "endSeconds": 174.56,
    "timestampLabel": "02:30",
    "durationLabel": "00:25",
    "description": "Previewing the strict allowlisted client view and creating a scoped hash-protected fragment link.",
    "cues": [
      {
        "id": "c5_1",
        "startSeconds": 149.59,
        "timestampLabel": "02:30",
        "text": "To collect structured client feedback, click Share for review and Preview Client View. Only allowlisted scope items appear; internal notes and risk internals remain excluded."
      },
      {
        "id": "c5_2",
        "startSeconds": 162.04,
        "timestampLabel": "02:42",
        "text": "Create Review Link issues a fourteen-day capability link carrying its token in the URL fragment, while storage saves only an S H A two-fifty-six hash of the frozen version-one snapshot."
      }
    ]
  },
  {
    "id": "ch6",
    "number": 6,
    "title": "Client Feedback Submission",
    "startSeconds": 174.56,
    "endSeconds": 197.14,
    "timestampLabel": "02:55",
    "durationLabel": "00:23",
    "description": "Opening the review link in an unauthenticated browser session, verifying token scrubbing, and submitting clinic feedback.",
    "cues": [
      {
        "id": "c6_1",
        "startSeconds": 174.56,
        "timestampLabel": "02:55",
        "text": "Opening the review URL in a separate unauthenticated browser immediately stores the token in session storage and scrubs it from the address bar."
      },
      {
        "id": "c6_2",
        "startSeconds": 183.63,
        "timestampLabel": "03:04",
        "text": "Clinic coordinator Doctor Maya Lin selects Request changes and details booking steps, a Razorpay preference, five website pages, clinic photos, and an optional SMS campaign idea."
      }
    ]
  },
  {
    "id": "ch7",
    "number": 7,
    "title": "Feedback Intelligence & Provenance",
    "startSeconds": 197.14,
    "endSeconds": 218.32,
    "timestampLabel": "03:17",
    "durationLabel": "00:21",
    "description": "Loading client responses in the owner brief and decomposing them into quote-verified atomic proposals.",
    "cues": [
      {
        "id": "c7_1",
        "startSeconds": 197.14,
        "timestampLabel": "03:17",
        "text": "Back in the owner workspace, clicking Refresh Status loads Doctor Maya Lin's persisted response inside Client Feedback Intelligence."
      },
      {
        "id": "c7_2",
        "startSeconds": 206.26,
        "timestampLabel": "03:26",
        "text": "After acknowledging processing, Analyse Feedback runs the local demo decomposer, producing five atomic proposals\u2014each anchored side-by-side to a verified verbatim quote."
      }
    ]
  },
  {
    "id": "ch8",
    "number": 8,
    "title": "Proposal Triage, Editing & Guardrails",
    "startSeconds": 218.32,
    "endSeconds": 257.5,
    "timestampLabel": "03:38",
    "durationLabel": "00:39",
    "description": "Accepting booking and pages proposals, editing the Razorpay preference proposal, saving edits before accepting, and rejecting out-of-scope campaigns.",
    "cues": [
      {
        "id": "c8_1",
        "startSeconds": 218.32,
        "timestampLabel": "03:38",
        "text": "Remember: accepting a feedback proposal stages a brief update, not a confirmed Decision Ledger entry. First we accept the appointment booking workflow proposal."
      },
      {
        "id": "c8_2",
        "startSeconds": 230.12,
        "timestampLabel": "03:50",
        "text": "Next, for online payments, we click Edit, clarify that Razorpay is a stated preference pending final gateway selection and merchant onboarding, click Save Edit, and then click Accept."
      },
      {
        "id": "c8_3",
        "startSeconds": 243.51,
        "timestampLabel": "04:04",
        "text": "BriefReady preserves our saved edits cleanly on acceptance. We then accept the five website pages, accept clinic photo clarification, and reject the out-of-scope SMS promotional blasts."
      }
    ]
  },
  {
    "id": "ch9",
    "number": 9,
    "title": "Safe Draft Generation & Replacement",
    "startSeconds": 257.5,
    "endSeconds": 282.31,
    "timestampLabel": "04:17",
    "durationLabel": "00:25",
    "description": "Generating Draft Revision 2 without altering Revision 1, then safely replacing the open draft as Revision 3.",
    "cues": [
      {
        "id": "c9_1",
        "startSeconds": 257.5,
        "timestampLabel": "04:17",
        "text": "With four verified proposals staged, clicking Generate Updated Brief Draft validates proposal provenance and creates Draft Revision two, Pending Owner Approval\u2014leaving Revision one untouched."
      },
      {
        "id": "c9_2",
        "startSeconds": 270.18,
        "timestampLabel": "04:30",
        "text": "If you adjust wording and regenerate while a draft is open, BriefReady prevents silent overwrites and lets you choose Discard Existing Draft and Regenerate to produce Draft Revision three safely."
      }
    ]
  },
  {
    "id": "ch10",
    "number": 10,
    "title": "Comparison, Provenance & Owner Approval",
    "startSeconds": 282.31,
    "endSeconds": 308.87,
    "timestampLabel": "04:42",
    "durationLabel": "00:27",
    "description": "Verifying exact canonical baseline hashes, inspecting scoped requirement and decision diffs, and approving Revision 3.",
    "cues": [
      {
        "id": "c10_1",
        "startSeconds": 282.31,
        "timestampLabel": "04:42",
        "text": "Clicking Review Draft Changes verifies the exact canonical baseline hash and opens side-by-side comparison. Booking workflow is confirmed while online payments stay Unclear with Razorpay preference preserved."
      },
      {
        "id": "c10_2",
        "startSeconds": 295.9,
        "timestampLabel": "04:56",
        "text": "The five core pages and unconfirmed branding clarification appear cleanly alongside verbatim quote provenance. Clicking Approve Draft and Make Current locks Revision three as our approved milestone."
      }
    ]
  },
  {
    "id": "ch11",
    "number": 11,
    "title": "Immutable History, Link Replacement & Export",
    "startSeconds": 308.87,
    "endSeconds": 342.3,
    "timestampLabel": "05:09",
    "durationLabel": "00:33",
    "description": "Restoring revisions non-destructively in both directions, revoking outdated review links, issuing an updated link, and exporting deliverables.",
    "cues": [
      {
        "id": "c11_1",
        "startSeconds": 308.87,
        "timestampLabel": "05:09",
        "text": "Inside Immutable Revision History, restoring Revision one creates approved Revision four without erasing history, and restoring Revision three cleanly brings back Revision five."
      },
      {
        "id": "c11_2",
        "startSeconds": 320.36,
        "timestampLabel": "05:20",
        "text": "In Share for review, the earlier version-one link is automatically flagged Outdated Snapshot. We revoke it and issue a fresh review link pointing to Revision five."
      },
      {
        "id": "c11_3",
        "startSeconds": 331.49,
        "timestampLabel": "05:31",
        "text": "Finally, Export Brief downloads the finalized brief as Markdown, Plain Text, or Word Docx alongside complete JSON backups and reports."
      }
    ]
  },
  {
    "id": "ch12",
    "number": 12,
    "title": "Privacy, Grounding & Approval Safeguards",
    "startSeconds": 342.3,
    "endSeconds": 359.88,
    "timestampLabel": "05:42",
    "durationLabel": "00:18",
    "description": "Summarizing evidence grounding, canonical baseline integrity, and explicit separation of feedback vs formal client approval.",
    "cues": [
      {
        "id": "c12_1",
        "startSeconds": 342.3,
        "timestampLabel": "05:42",
        "text": "Every step in BriefReady keeps accountability crystal clear: client comments never auto-confirm decisions, edits and baselines are hash-verified, and manual work stays protected."
      },
      {
        "id": "c12_2",
        "startSeconds": 354.84,
        "timestampLabel": "05:55",
        "text": "Thanks for watching the BriefReady version three walkthrough."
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
