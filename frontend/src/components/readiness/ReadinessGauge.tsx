"use client";

import type { ReadinessClassification } from "@/types/analysis";

function gaugeColorForClassification(classification: ReadinessClassification): {
  stroke: string;
  badgeBg: string;
  badgeText: string;
  ring: string;
} {
  switch (classification) {
    case "Ready for Agreement":
      return {
        stroke: "#059669",
        badgeBg: "bg-emerald-50 border-emerald-200",
        badgeText: "text-emerald-800",
        ring: "#a7f3d0",
      };
    case "Ready for Estimation":
      return {
        stroke: "#4f46e5",
        badgeBg: "bg-indigo-50 border-indigo-200",
        badgeText: "text-indigo-800",
        ring: "#c7d2fe",
      };
    case "Needs Clarification":
      return {
        stroke: "#d97706",
        badgeBg: "bg-amber-50 border-amber-200",
        badgeText: "text-amber-800",
        ring: "#fde68a",
      };
    default:
      return {
        stroke: "#dc2626",
        badgeBg: "bg-red-50 border-red-200",
        badgeText: "text-red-800",
        ring: "#fecaca",
      };
  }
}

export function ReadinessGauge({
  score,
  rawScore,
  classification,
  insufficientlyAssessed = false,
  blockerCapApplied = false,
}: {
  score: number;
  rawScore: number;
  classification: ReadinessClassification;
  insufficientlyAssessed?: boolean;
  blockerCapApplied?: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const radius = 92;
  const cx = 130;
  const cy = 122;
  const circumference = Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  // Needle endpoint angle from pi (left = 0) to 0 (right = 100)
  const angleRad = Math.PI * (1 - clamped / 100);
  const needleX = cx + (radius - 14) * Math.cos(angleRad);
  const needleY = cy - (radius - 14) * Math.sin(angleRad);

  const colors = gaugeColorForClassification(classification);

  return (
    <div className="flex flex-col items-center justify-center py-2">
      <svg
        viewBox="0 0 260 150"
        className="w-full max-w-[280px] overflow-visible"
        role="img"
        aria-label={`Project Readiness Gauge: ${clamped} out of 100, ${classification}`}
      >
        {/* Background track semicircle */}
        <path
          d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
          fill="none"
          stroke="#e2e8f0"
          strokeWidth="16"
          strokeLinecap="round"
        />

        {/* Zone ticks (40, 70, 85) subtle reference markers */}
        {[40, 70, 85].map((tick) => {
          const theta = Math.PI * (1 - tick / 100);
          const x1 = cx + (radius - 10) * Math.cos(theta);
          const y1 = cy - (radius - 10) * Math.sin(theta);
          const x2 = cx + (radius + 10) * Math.cos(theta);
          const y2 = cy - (radius + 10) * Math.sin(theta);
          return (
            <line
              key={tick}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="#cbd5e1"
              strokeWidth="1.5"
            />
          );
        })}

        {/* Animated active score arc */}
        <path
          d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
          fill="none"
          stroke={colors.stroke}
          strokeWidth="16"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{
            transition:
              "stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1), stroke 300ms ease",
          }}
        />

        {/* Smooth needle pointer */}
        <line
          x1={cx}
          y1={cy}
          x2={needleX}
          y2={needleY}
          stroke="#0f172a"
          strokeWidth="2.5"
          strokeLinecap="round"
          style={{ transition: "all 600ms cubic-bezier(0.22, 1, 0.36, 1)" }}
        />
        <circle cx={cx} cy={cy} r="5.5" fill="#0f172a" />

        {/* Scale endpoint labels */}
        <text
          x={cx - radius}
          y={cy + 18}
          textAnchor="middle"
          className="fill-slate-400 text-[10px] font-mono"
        >
          0
        </text>
        <text
          x={cx + radius}
          y={cy + 18}
          textAnchor="middle"
          className="fill-slate-400 text-[10px] font-mono"
        >
          100
        </text>

        {/* Numeric Score Readout */}
        <text
          x={cx}
          y={cy - 22}
          textAnchor="middle"
          data-testid="readiness-score-value"
          className="fill-slate-900 text-4xl font-bold tracking-tight"
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          {insufficientlyAssessed ? "—" : clamped}
        </text>
        <text
          x={cx}
          y={cy - 5}
          textAnchor="middle"
          className="fill-slate-500 text-[11px] font-medium"
        >
          {insufficientlyAssessed ? "Insufficiently Assessed" : "out of 100"}
        </text>
      </svg>

      <div
        data-testid="readiness-classification"
        className={`mt-2 inline-flex items-center rounded-full border px-3.5 py-1 text-xs font-semibold ${colors.badgeBg} ${colors.badgeText}`}
      >
        {insufficientlyAssessed ? "Insufficiently Assessed" : classification}
      </div>

      {blockerCapApplied && rawScore > clamped && (
        <p
          data-testid="readiness-cap-summary"
          className="mt-2 text-center text-xs text-slate-600"
        >
          Uncapped dimension average: <strong>{rawScore}/100</strong> (capped by
          critical blockers)
        </p>
      )}
    </div>
  );
}
