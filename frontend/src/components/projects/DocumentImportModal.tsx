"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  FileText,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { useAnalysis } from "@/contexts/AnalysisContext";
import {
  extractClientRequestFromFile,
  type DocumentImportResult,
} from "@/lib/documentImport";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export function DocumentImportModal({
  open,
  onClose,
  onUseTextDirectly,
}: {
  open: boolean;
  onClose: () => void;
  onUseTextDirectly?: (extractedText: string) => void;
}) {
  const router = useRouter();
  const { startNewProjectWorkspace, setOriginalRequest } = useAnalysis();

  const [extracting, setExtracting] = useState(false);
  const [result, setResult] = useState<DocumentImportResult | null>(null);
  const [editableText, setEditableText] = useState("");

  if (!open) return null;

  const reset = () => {
    setExtracting(false);
    setResult(null);
    setEditableText("");
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setExtracting(true);
    setResult(null);
    const extracted = await extractClientRequestFromFile(file);
    setExtracting(false);
    setResult(extracted);
    setEditableText(extracted.extractedText);
  };

  const handleOpenInWorkspace = () => {
    const trimmed = editableText.trim();
    if (!trimmed) return;
    if (onUseTextDirectly) {
      onUseTextDirectly(trimmed);
      handleClose();
      return;
    }
    startNewProjectWorkspace();
    setOriginalRequest(trimmed);
    handleClose();
    router.push("/workspace");
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="document-import-title"
      data-testid="document-import-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
    >
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
              <FileText className="h-4 w-4" />
            </span>
            <div>
              <h2
                id="document-import-title"
                className="text-base font-semibold text-slate-900"
              >
                Import Previous Client Request
              </h2>
              <p className="text-xs text-slate-500">
                Extract plain text deterministically from <code>.txt</code>,{" "}
                <code>.md</code>, <code>.docx</code>, or text-based{" "}
                <code>.pdf</code> files. Gemini is never called automatically.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close document import modal"
            onClick={handleClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-4 py-5 text-center hover:border-indigo-400 hover:bg-indigo-50/30">
            {extracting ? (
              <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
            ) : (
              <Upload className="h-5 w-5 text-slate-500" />
            )}
            <span className="mt-2 text-xs font-semibold text-slate-800">
              {extracting
                ? "Extracting readable text..."
                : result?.filename ||
                  "Select .txt, .md, .docx, or text-based .pdf file"}
            </span>
            <span className="mt-1 text-[11px] text-slate-500">
              Max file size 4 MB · OCR is not run on scanned PDFs
            </span>
            <input
              type="file"
              accept=".txt,.md,.markdown,.docx,.pdf"
              onChange={(e) => void handleFilePick(e)}
              className="sr-only"
              data-testid="document-file-input"
            />
          </label>

          {result && !result.ok && result.error && (
            <div
              role="alert"
              data-testid="document-import-error"
              className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div>
                  <p className="font-semibold">Document extraction issue</p>
                  <p className="mt-0.5">{result.error}</p>
                  <button
                    type="button"
                    onClick={() => {
                      if (!onUseTextDirectly) {
                        startNewProjectWorkspace();
                        handleClose();
                        router.push("/workspace");
                      } else {
                        handleClose();
                      }
                    }}
                    className="mt-2 font-semibold text-indigo-700 underline"
                  >
                    Paste client text manually instead
                  </button>
                </div>
              </div>
            </div>
          )}

          {result?.ok && (
            <div className="space-y-2">
              {result.warning && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {result.warning}
                </p>
              )}
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor="imported-request-preview"
                  className="font-semibold text-slate-800"
                >
                  Review &amp; Edit Extracted Client Request
                </label>
                <span className="text-slate-500">
                  {editableText.length.toLocaleString()} characters
                </span>
              </div>
              <Textarea
                id="imported-request-preview"
                rows={8}
                value={editableText}
                onChange={(e) => setEditableText(e.target.value)}
                className="font-sans text-xs leading-relaxed"
              />
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
          <Button type="button" variant="outline" size="sm" onClick={handleClose}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!editableText.trim()}
            onClick={handleOpenInWorkspace}
          >
            {onUseTextDirectly
              ? "Load into Request Input"
              : "Load in Request Workspace"}
          </Button>
        </div>
      </div>
    </div>
  );
}
