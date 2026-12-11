import Link from "next/link";
import { ArrowLeft, ArrowRight, FolderKanban } from "lucide-react";
import { Button } from "@/components/ui/button";

export function StageFooterNav({
  backHref,
  backLabel,
  nextHref,
  nextLabel,
  nextDisabled = false,
}: {
  backHref?: string;
  backLabel?: string;
  nextHref?: string;
  nextLabel?: string;
  nextDisabled?: boolean;
}) {
  return (
    <nav
      aria-label="Stage Footer Navigation"
      className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-5 print:hidden"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/projects">
          <Button type="button" variant="ghost" size="sm" className="gap-1.5 text-slate-600">
            <FolderKanban className="h-3.5 w-3.5" />
            Project Library
          </Button>
        </Link>
        {backHref && backLabel && (
          <Link href={backHref}>
            <Button type="button" variant="outline" size="sm" className="gap-1.5">
              <ArrowLeft className="h-3.5 w-3.5" />
              {backLabel}
            </Button>
          </Link>
        )}
      </div>

      {nextHref && nextLabel && (
        <Link href={nextDisabled ? "/workspace" : nextHref} aria-disabled={nextDisabled}>
          <Button
            type="button"
            size="sm"
            disabled={nextDisabled}
            className="gap-1.5"
          >
            <span>{nextLabel}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </Link>
      )}
    </nav>
  );
}
