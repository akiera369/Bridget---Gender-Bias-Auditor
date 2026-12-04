import { Info } from 'lucide-react';
import { ScoreFactor } from '../../types/audit';
import { SCORE_DESIGN_DISCLAIMER } from '../../utils/inclusivityScoring';

interface InclusivityScorePanelProps {
  score: number;
  scoreBreakdown: ScoreFactor[];
  scoreDisclaimer?: string;
}

function getScoreDescriptor(score: number): string {
  if (score >= 85) return 'Strong Neutrality Baseline';
  if (score >= 65) return 'Moderate Revision Recommended';
  return 'Substantial Revision Recommended';
}

export function InclusivityScorePanel({
  score,
  scoreBreakdown,
  scoreDisclaimer,
}: InclusivityScorePanelProps) {
  const clampedScore = Math.max(0, Math.min(100, score));
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset =
    circumference - (clampedScore / 100) * circumference;

  return (
    <section
      aria-labelledby="inclusivity-score-heading"
      className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch"
    >
      {/* Left Card: Overall Indicative Inclusivity Score */}
      <div className="lg:col-span-5 bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 flex flex-col justify-between space-y-5">
        <div className="space-y-1">
          <p className="text-xs font-medium text-[#2E2C39]/70">
            Screening Criteria Assessment Only · Never Evaluates Candidates
          </p>
          <h2
            id="inclusivity-score-heading"
            className="font-display text-lg font-semibold text-[#2E2C39]"
          >
            Indicative Inclusivity Score
          </h2>
        </div>

        <div className="flex items-center gap-5 py-2">
          <div className="relative w-28 h-28 shrink-0 flex items-center justify-center">
            <svg
              className="w-28 h-28 -rotate-90"
              viewBox="0 0 104 104"
              aria-hidden="true"
            >
              <circle
                cx="52"
                cy="52"
                r={radius}
                fill="none"
                stroke="#EFEFF4"
                strokeWidth="10"
              />
              <circle
                cx="52"
                cy="52"
                r={radius}
                fill="none"
                stroke="#AFA3D6"
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="font-display text-2xl font-bold text-[#2E2C39] tabular-nums">
                {clampedScore}
              </span>
              <span className="text-xs text-[#2E2C39]/70 tabular-nums">
                / 100
              </span>
            </div>
          </div>

          <div className="space-y-1.5 min-w-0">
            <p className="font-display text-base font-semibold text-[#2E2C39]">
              {getScoreDescriptor(clampedScore)}
            </p>
            <p className="text-xs sm:text-sm text-[#2E2C39]/80 leading-relaxed">
              Calculated deterministically on the server as the rounded weighted
              average of the four rubric factors.
            </p>
          </div>
        </div>

        <div className="bg-[#EFEFF4] border border-[#D5CEEC] rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-[#2E2C39]/85 leading-relaxed">
          <Info className="w-4 h-4 text-[#2E2C39] shrink-0 mt-0.5" aria-hidden="true" />
          <p>{scoreDisclaimer?.trim() || SCORE_DESIGN_DISCLAIMER}</p>
        </div>
      </div>

      {/* Right Card: Weighted Factor Breakdown */}
      <div className="lg:col-span-7 bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-display text-lg font-semibold text-[#2E2C39]">
            Weighted Rubric Breakdown
          </h3>
          <span className="text-xs text-[#2E2C39]/70 tabular-nums">
            Weights total 100% (35% · 30% · 25% · 10%)
          </span>
        </div>

        <div className="divide-y divide-[#EFEFF4]">
          {scoreBreakdown.map((factor) => (
            <div key={factor.key} className="py-3.5 first:pt-1 last:pb-1 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <div className="font-semibold text-[#2E2C39]">
                  {factor.label}
                  <span className="ml-2 text-xs font-medium text-[#2E2C39]/70 tabular-nums">
                    ({factor.weightPercent}% weight)
                  </span>
                </div>
                <span className="font-semibold text-[#2E2C39] tabular-nums">
                  {factor.subScore} / 100
                </span>
              </div>

              <div
                className="w-full h-2 rounded-full bg-[#EFEFF4] overflow-hidden"
                role="progressbar"
                aria-label={`${factor.label} score`}
                aria-valuenow={factor.subScore}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="h-full rounded-full bg-[#AFA3D6] transition-all duration-300"
                  style={{ width: `${factor.subScore}%` }}
                />
              </div>

              <p className="text-xs text-[#2E2C39]/80 leading-relaxed">
                {factor.justification}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
