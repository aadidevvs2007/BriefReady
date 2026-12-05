import type {
  ClarificationQuestion,
  ClarificationResponseState,
  DeliverableChecklistItem,
  GeneratedBrief,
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

export function triggerFileDownload(
  filename: string,
  content: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
