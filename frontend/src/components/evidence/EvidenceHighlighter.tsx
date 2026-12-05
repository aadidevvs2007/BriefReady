"use client";

import { useEffect, useMemo, useRef } from "react";
import { Quote } from "lucide-react";
import type { ActiveEvidenceSelection } from "@/contexts/AnalysisContext";
import type { EvidenceMatch } from "@/types/analysis";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

interface TextSegment {
  text: string;
  highlighted: boolean;
  matchIndex: number | null;
}

function buildHighlightedSegments(
  originalRequest: string,
  matches: EvidenceMatch[]
): TextSegment[] {
  if (!matches.length) {
    return [{ text: originalRequest, highlighted: false, matchIndex: null }];
  }

  const sorted = [...matches]
    .filter((m) => m.start >= 0 && m.end <= originalRequest.length && m.start < m.end)
    .sort((a, b) => a.start - b.start);

  const segments: TextSegment[] = [];
  let cursor = 0;

  sorted.forEach((match, idx) => {
    const start = Math.max(cursor, match.start);
    if (start > cursor) {
      segments.push({
        text: originalRequest.slice(cursor, start),
        highlighted: false,
        matchIndex: null,
      });
    }
    if (match.end > start) {
      segments.push({
        text: originalRequest.slice(start, match.end),
        highlighted: true,
        matchIndex: idx,
      });
      cursor = match.end;
    }
  });

  if (cursor < originalRequest.length) {
    segments.push({
      text: originalRequest.slice(cursor),
      highlighted: false,
      matchIndex: null,
    });
  }

  return segments;
}

export function EvidenceHighlighter({
  originalRequest,
  activeEvidence,
  clickablePhrases,
  onSelectPhrase,
}: {
  originalRequest: string;
  activeEvidence: ActiveEvidenceSelection | null;
  clickablePhrases: Array<{
    id: string;
    label: string;
    quote: string;
    matches: EvidenceMatch[];
  }>;
  onSelectPhrase: (sel: ActiveEvidenceSelection) => void;
}) {
  const firstHighlightRef = useRef<HTMLElement | null>(null);

  const segments = useMemo(
    () =>
      buildHighlightedSegments(
        originalRequest,
        activeEvidence?.matches ?? []
      ),
    [originalRequest, activeEvidence]
  );

  useEffect(() => {
    if (firstHighlightRef.current && typeof firstHighlightRef.current.scrollIntoView === "function") {
      firstHighlightRef.current.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [activeEvidence]);

  return (
    <Card className="lg:sticky lg:top-20">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Quote className="h-4 w-4 text-indigo-600" />
            <CardTitle>Original Request &amp; Source Evidence</CardTitle>
          </div>
          {activeEvidence && (
            <Badge variant="indigo">
              {activeEvidence.matches.length}{" "}
              {activeEvidence.matches.length === 1 ? "match" : "matches"}
            </Badge>
          )}
        </div>
        <p className="text-xs text-slate-500">
          {activeEvidence
            ? `Highlighting verified source text for ${activeEvidence.label}`
            : "Select any requirement, vague phrase, or conflict to highlight its exact source wording."}
        </p>
      </CardHeader>

      <CardContent className="space-y-4">
        <div
          data-testid="original-request-viewer"
          className="max-h-[380px] overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-4 font-sans text-sm leading-relaxed text-slate-800"
        >
          {segments.map((seg, idx) =>
            seg.highlighted ? (
              <mark
                key={`seg-${idx}`}
                ref={seg.matchIndex === 0 ? firstHighlightRef : undefined}
                data-testid="evidence-highlight"
                className="rounded bg-amber-200/90 px-0.5 font-medium text-slate-950 ring-1 ring-amber-400"
              >
                {seg.text}
              </mark>
            ) : (
              <span key={`seg-${idx}`}>{seg.text}</span>
            )
          )}
        </div>

        {clickablePhrases.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Verified Source Phrases
            </p>
            <div className="flex flex-wrap gap-1.5">
              {clickablePhrases.map((phrase) => {
                const isSelected = activeEvidence?.id === phrase.id;
                return (
                  <button
                    key={phrase.id}
                    type="button"
                    onClick={() =>
                      onSelectPhrase({
                        id: phrase.id,
                        label: phrase.label,
                        matches: phrase.matches,
                      })
                    }
                    className={`rounded-md border px-2 py-1 text-left text-xs transition-colors ${
                      isSelected
                        ? "border-indigo-500 bg-indigo-50 font-medium text-indigo-800"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    &ldquo;{phrase.quote}&rdquo;
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
