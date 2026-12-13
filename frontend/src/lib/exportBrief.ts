import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import type {
  AnalysisResponse,
  ClarificationQuestion,
  ClarificationResponseState,
  DecisionLedgerEntry,
  DeliverableChecklistItem,
  GeneratedBrief,
  ReadinessAssessment,
} from "@/types/analysis";

function formatList(items: string[], markdown: boolean): string {
  if (!items.length) return markdown ? "- To be confirmed" : "  - To be confirmed";
  return items
    .map((line) => (markdown ? `- ${line}` : `  - ${line}`))
    .join("\n");
}

export function formatClarificationQuestionsText(
  questions: ClarificationQuestion[],
  responses: Record<string, ClarificationResponseState>,
  markdown = false
): string {
  if (!questions.length) {
    return "No outstanding clarification questions.";
  }

  return questions
    .map((q, index) => {
      const state = responses[q.id];
      const header = markdown
        ? `### ${index + 1}. [${q.priority}] ${q.question}`
        : `${index + 1}. [${q.priority}] ${q.question}`;
      const reasonLine = markdown
        ? `- **Why it matters:** ${q.reason}`
        : `   Why it matters: ${q.reason}`;
      const optionsLine =
        q.suggested_options.length > 0
          ? markdown
            ? `- **Suggested options:** ${q.suggested_options.join(" | ")}`
            : `   Suggested options: ${q.suggested_options.join(" | ")}`
          : null;
      const confirmedLine =
        state?.confirmedByClient && state.confirmedResponse.trim()
          ? markdown
            ? `- **Client Confirmed Answer:** ${state.confirmedResponse.trim()}`
            : `   Client Confirmed Answer: ${state.confirmedResponse.trim()}`
          : null;

      return [header, reasonLine, optionsLine, confirmedLine]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
}

export function formatBriefDocument(params: {
  projectType: string;
  mode: "live_gemini" | "sample_demo";
  brief: GeneratedBrief;
  checklist: DeliverableChecklistItem[];
  questions: ClarificationQuestion[];
  responses: Record<string, ClarificationResponseState>;
  format: "markdown" | "text";
}): string {
  const { projectType, mode, brief, checklist, questions, responses, format } =
    params;
  const md = format === "markdown";
  const h1 = (title: string) => (md ? `# ${title}` : `${title.toUpperCase()}\n${"=".repeat(title.length)}`);
  const h2 = (title: string) => (md ? `## ${title}` : `\n${title}\n${"-".repeat(title.length)}`);

  const checklistLines = checklist.map((item) => {
    const box = item.completed ? "[x]" : "[ ]";
    return `${box} ${item.title} (${item.status_label})`;
  });

  const sections = [
    h1(`BriefReady Project Brief — ${projectType}`),
    mode === "sample_demo"
      ? "> Mode: Illustrative Sample Demonstration Mode"
      : "> Mode: Live Gemini Evidence-Grounded Analysis",
    "",
    h2("1. Project Overview"),
    brief.project_overview,
    "",
    h2("2. Project Objectives"),
    formatList(brief.project_objectives, md),
    "",
    h2("3. Confirmed Requirements"),
    formatList(brief.confirmed_requirements, md),
    "",
    h2("4. Confirmed Deliverables"),
    formatList(brief.confirmed_deliverables, md),
    "",
    h2("5. Functional Features"),
    formatList(brief.functional_features, md),
    "",
    h2("6. Constraints and Deadlines"),
    formatList(brief.constraints_and_deadlines, md),
    "",
    h2("7. Responsibilities"),
    formatList(brief.responsibilities, md),
    "",
    h2("8. Outstanding Decisions (To Be Confirmed)"),
    formatList(brief.outstanding_decisions, md),
    "",
    h2("9. Deliverables Checklist"),
    formatList(checklistLines, md),
    "",
    h2("10. Client Clarification Questions"),
    formatClarificationQuestionsText(questions, responses, md),
    "",
    h2("Draft Acceptance Criteria Suggestions (Requires Client Review)"),
    formatList(brief.draft_acceptance_criteria_suggestions, md),
  ];

  if (brief.optional_ai_suggestions.length > 0) {
    sections.push(
      "",
      h2("Optional AI Suggestions (Outside Confirmed Scope)"),
      formatList(brief.optional_ai_suggestions, md)
    );
  }

  return sections.join("\n");
}

export function triggerBlobDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function triggerFileDownload(
  filename: string,
  content: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  triggerBlobDownload(filename, blob);
}

export function formatCompleteProjectReport(params: {
  projectName: string;
  analysis: AnalysisResponse;
  brief: GeneratedBrief;
  checklist: DeliverableChecklistItem[];
  questions: ClarificationQuestion[];
  responses: Record<string, ClarificationResponseState>;
  decisions: DecisionLedgerEntry[];
  readiness: ReadinessAssessment | null;
  format: "markdown" | "text";
}): string {
  const {
    projectName,
    analysis,
    brief,
    checklist,
    questions,
    responses,
    decisions,
    readiness,
    format,
  } = params;
  const md = format === "markdown";
  const h1 = (title: string) =>
    md ? `# ${title}` : `${title.toUpperCase()}\n${"=".repeat(title.length)}`;
  const h2 = (title: string) =>
    md ? `## ${title}` : `\n${title}\n${"-".repeat(title.length)}`;

  const reqLines = analysis.requirements.map((req) => {
    const evidence = req.evidence_quote
      ? `Quote: "${req.evidence_quote}" (${req.evidence_verified ? "Verified" : "Unverified"})`
      : "No verbatim quotation";
    return `${req.id} [${req.status}${req.manually_reviewed ? " · Manually Reviewed" : ""}] ${req.title} — ${req.description} (${evidence})`;
  });

  const decisionLines = decisions.map((d) => {
    const resp = d.clientResponse.trim()
      ? ` | Client Response: "${d.clientResponse.trim()}"`
      : "";
    const histCount = d.history?.length ?? 0;
    return `${d.id} [${d.status} · ${d.impact}] ${d.title}${d.owner ? ` (Owner: ${d.owner})` : ""}${resp} [History entries: ${histCount}]`;
  });

  const readinessLines = readiness
    ? [
        `Score: ${readiness.overall_score}/100 (${readiness.classification}) — Measures scope completeness, NOT probability of project success.`,
        ...readiness.dimensions.map(
          (dim) =>
            `${dim.label} (${Math.round(dim.weight * 100)}%): ${dim.status === "Assessed" && dim.score !== null ? `${dim.score}/100` : "Insufficiently Assessed"} — ${dim.summary}`
        ),
        ...readiness.risks.map(
          (r) => `${r.id} [${r.severity} · ${r.status}] ${r.title}: ${r.description}`
        ),
      ]
    : ["Readiness assessment unavailable."];

  const checklistLines = checklist.map(
    (item) => `${item.completed ? "[x]" : "[ ]"} ${item.title} (${item.status_label})`
  );

  const sections = [
    h1(`BriefReady Complete Project Report — ${projectName}`),
    md
      ? "> Notice: Human-readable report. Use Download Project Backup (.briefready.json) for portable full-state backup and restoration."
      : "Notice: Human-readable report. Use Download Project Backup (.briefready.json) for portable full-state backup and restoration.",
    `Project Type: ${analysis.project_type} | Mode: ${analysis.mode === "sample_demo" ? "Sample Demonstration" : "Live Gemini Analysis"}`,
    "",
    h2("1. Original Client Request"),
    analysis.original_request,
    "",
    h2("2. Requirements & Source Evidence"),
    formatList(reqLines, md),
    "",
    h2("3. Six-State Decision Ledger"),
    formatList(decisionLines, md),
    "",
    h2("4. Scope Risk & Readiness Assessment"),
    formatList(readinessLines, md),
    "",
    h2("5. Current Brief & Objectives"),
    brief.project_overview,
    formatList(brief.project_objectives, md),
    "",
    h2("6. Confirmed Scope & Deliverables"),
    formatList(brief.confirmed_requirements, md),
    formatList(checklistLines, md),
    "",
    h2("7. Clarification Questions & Recorded Client Replies"),
    formatClarificationQuestionsText(questions, responses, md),
  ];

  return sections.join("\n");
}

function makeDocxSectionParagraphs(heading: string, lines: string[]): Paragraph[] {
  const safeLines = lines.length > 0 ? lines : ["To be confirmed."];
  return [
    new Paragraph({
      text: heading,
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 240, after: 100 },
    }),
    ...safeLines.map(
      (line) =>
        new Paragraph({
          children: [new TextRun(line)],
          spacing: { after: 80 },
        })
    ),
  ];
}

export async function generateBriefDocxBlob(params: {
  projectType: string;
  mode: "live_gemini" | "sample_demo";
  brief: GeneratedBrief;
  checklist: DeliverableChecklistItem[];
  questions: ClarificationQuestion[];
  responses: Record<string, ClarificationResponseState>;
}): Promise<Blob> {
  const { projectType, mode, brief, checklist, questions, responses } = params;
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            text: `BriefReady Project Brief — ${projectType}`,
            heading: HeadingLevel.TITLE,
          }),
          new Paragraph({
            children: [
              new TextRun({
                text:
                  mode === "sample_demo"
                    ? "Mode: Illustrative Sample Demonstration"
                    : "Mode: Evidence-Grounded Project Brief",
                italics: true,
              }),
            ],
            spacing: { after: 200 },
          }),
          ...makeDocxSectionParagraphs("1. Project Overview", [
            brief.project_overview,
          ]),
          ...makeDocxSectionParagraphs(
            "2. Project Objectives",
            brief.project_objectives
          ),
          ...makeDocxSectionParagraphs(
            "3. Confirmed Requirements",
            brief.confirmed_requirements
          ),
          ...makeDocxSectionParagraphs(
            "4. Confirmed Deliverables",
            brief.confirmed_deliverables
          ),
          ...makeDocxSectionParagraphs(
            "5. Functional Features",
            brief.functional_features
          ),
          ...makeDocxSectionParagraphs(
            "6. Constraints & Deadlines",
            brief.constraints_and_deadlines
          ),
          ...makeDocxSectionParagraphs(
            "7. Responsibilities",
            brief.responsibilities
          ),
          ...makeDocxSectionParagraphs(
            "8. Outstanding Decisions",
            brief.outstanding_decisions
          ),
          ...makeDocxSectionParagraphs(
            "9. Deliverables Checklist",
            checklist.map(
              (c) => `${c.completed ? "[x]" : "[ ]"} ${c.title} (${c.status_label})`
            )
          ),
          ...makeDocxSectionParagraphs(
            "10. Clarification Questions",
            formatClarificationQuestionsText(questions, responses, false).split(
              "\n"
            )
          ),
        ],
      },
    ],
  });
  return Packer.toBlob(doc);
}

export async function generateCompleteReportDocxBlob(params: {
  projectName: string;
  analysis: AnalysisResponse;
  brief: GeneratedBrief;
  checklist: DeliverableChecklistItem[];
  questions: ClarificationQuestion[];
  responses: Record<string, ClarificationResponseState>;
  decisions: DecisionLedgerEntry[];
  readiness: ReadinessAssessment | null;
}): Promise<Blob> {
  const reportText = formatCompleteProjectReport({
    ...params,
    format: "text",
  });
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            text: `BriefReady Complete Project Report — ${params.projectName}`,
            heading: HeadingLevel.TITLE,
          }),
          ...reportText.split("\n").map(
            (line) =>
              new Paragraph({
                children: [new TextRun(line)],
                spacing: { after: 60 },
              })
          ),
        ],
      },
    ],
  });
  return Packer.toBlob(doc);
}
