import { AlertOctagon, AlertTriangle, ArrowRight, Check, Info } from 'lucide-react';
import { RiskLevel, ScreeningFinding } from '../../types/audit';

interface ScreeningFindingCardProps {
  finding: ScreeningFinding;
  isSelected: boolean;
  isApplied: boolean;
  onSelect: () => void;
  onApplyRewrite: (finding: ScreeningFinding) => void;
}

function RiskIndicator({ level }: { level: RiskLevel }) {
  if (level === 'HIGH') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#2E2C39] text-[#FFFFFF] text-xs font-semibold whitespace-nowrap">
        <AlertOctagon className="w-3.5 h-3.5" aria-hidden="true" />
        <span>HIGH RISK</span>
      </span>
    );
  }
  if (level === 'MEDIUM') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#AFA3D6] text-[#2E2C39] text-xs font-semibold whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
        <span>MEDIUM RISK</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#D5CEEC] text-[#2E2C39] border border-dashed border-[#2E2C39]/40 text-xs font-semibold whitespace-nowrap">
      <Info className="w-3.5 h-3.5" aria-hidden="true" />
      <span>LOW RISK</span>
    </span>
  );
}

export function ScreeningFindingCard({
  finding,
  isSelected,
  isApplied,
  onSelect,
  onApplyRewrite,
}: ScreeningFindingCardProps) {
  const requiresManualReview =
    finding.riskLevel === 'LOW' || finding.uncertaintyNote.trim().length > 0;

  return (
    <article
      id={`finding-card-${finding.id}`}
      onClick={onSelect}
      className={`rounded-xl border p-4 sm:p-5 space-y-3.5 transition-colors cursor-pointer ${
        isSelected
          ? 'bg-[#D5CEEC]/25 border-[#2E2C39]'
          : 'bg-[#FFFFFF] border-[#D5CEEC] hover:border-[#AFA3D6]'
      }`}
    >
      {/* Header row with Risk Level + Category */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-pressed={isSelected}
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
          className="flex flex-wrap items-center gap-2.5 text-left rounded-md px-0.5 py-0.5 -mx-0.5 -my-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
        >
          <RiskIndicator level={finding.riskLevel} />
          <span className="text-xs font-semibold text-[#2E2C39]">
            {finding.biasCategory}
          </span>
          {requiresManualReview && (
            <span className="text-xs font-medium text-[#2E2C39]/80">
              · Additional manual review advised
            </span>
          )}
        </button>

        <span className="text-xs text-[#2E2C39]/70 tabular-nums">
          Chars {finding.startIndex}–{finding.endIndex}
        </span>
      </div>

      {/* Exact Flagged Text */}
      <div className="bg-[#EFEFF4] border border-[#D5CEEC] rounded-lg px-3.5 py-2.5 space-y-1">
        <p className="text-xs font-semibold text-[#2E2C39]/70">
          Flagged Screening Text
        </p>
        <p className="text-sm font-medium text-[#2E2C39] leading-relaxed">
          &ldquo;{finding.flaggedText}&rdquo;
        </p>
      </div>

      {/* Contextual Explanation */}
      <div className="space-y-1.5 text-sm text-[#2E2C39]/85 leading-relaxed">
        <p>
          <span className="font-semibold text-[#2E2C39]">Potential concern: </span>
          {finding.explanation}
        </p>
        {finding.uncertaintyNote && (
          <p className="text-xs text-[#2E2C39]/80 bg-[#EFEFF4]/70 rounded-lg px-3 py-2">
            <span className="font-semibold text-[#2E2C39]">
              Contextual uncertainty &amp; manual review note:{' '}
            </span>
            {finding.uncertaintyNote}
          </p>
        )}
      </div>

      {/* Recommended Rewrite */}
      <div className="pt-2 border-t border-[#EFEFF4] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-[#2E2C39]">
            Recommended Objective Rewrite (AI Suggestion)
          </p>
          {isApplied && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#2E2C39]">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Applied to editor</span>
            </span>
          )}
        </div>

        <p className="text-sm text-[#2E2C39] bg-[#D5CEEC]/35 border border-[#D5CEEC] rounded-lg px-3.5 py-2.5 leading-relaxed">
          {finding.recommendedRewrite}
        </p>

        <p className="text-xs text-[#2E2C39]/75 leading-relaxed">
          <span className="font-semibold text-[#2E2C39]">Why this helps: </span>
          {finding.rewriteRationale}
        </p>

        <div className="pt-1 flex justify-end">
          <button
            type="button"
            disabled={isApplied}
            onClick={(e) => {
              e.stopPropagation();
              if (!isApplied) {
                onApplyRewrite(finding);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#2E2C39] bg-[#EFEFF4] hover:bg-[#D5CEEC] border border-[#D5CEEC] disabled:opacity-60 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
          >
            {isApplied ? (
              <>
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Rewrite Applied</span>
              </>
            ) : (
              <>
                <span>Apply Rewrite to Editor</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
}
