"use client";

import React from "react";
import { FileCheck2, ShieldCheck, Wrench } from "lucide-react";
import {
  MAINTENANCE_DESCRIPTION,
  MAINTENANCE_HEADING,
} from "@/lib/maintenance";

export function MaintenanceScreen() {
  return (
    <main
      role="main"
      aria-labelledby="maintenance-screen-heading"
      data-testid="frontend-maintenance-screen"
      className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 px-4 py-12 text-slate-100"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900/90 p-7 shadow-2xl sm:p-9">
        <div className="mb-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-300 ring-1 ring-indigo-500/40">
              <FileCheck2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="text-base font-bold tracking-tight text-white">
              BriefReady
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-medium text-amber-200">
            <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
            Scheduled Maintenance
          </span>
        </div>

        <h1
          id="maintenance-screen-heading"
          className="text-xl font-bold tracking-tight text-white sm:text-2xl"
        >
          {MAINTENANCE_HEADING}
        </h1>

        <p className="mt-3 text-sm leading-relaxed text-slate-300">
          {MAINTENANCE_DESCRIPTION}
        </p>

        <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 text-xs leading-relaxed text-slate-300">
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
            aria-hidden="true"
          />
          <span>
            Interactive workspace and review actions are paused while updates
            complete so no edits or review submissions are lost.
          </span>
        </div>
      </div>
    </main>
  );
}
