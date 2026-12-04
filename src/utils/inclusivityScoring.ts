import { ScoreFactor, ScoreFactorKey, ScreeningFinding } from '../types/audit';

export const APPROVED_RUBRIC_WEIGHTS: Record<ScoreFactorKey, number> = {
  genderedLanguageNeutrality: 35,
  proxyBarrierAbsence: 30,
  roleRelevanceNecessity: 25,
  objectiveCompetencyClarity: 10,
};

export const SCORE_DESIGN_DISCLAIMER =
  'This 0–100 score is an indicative design-based assessment calculated using proposed rubric weights (35% / 30% / 25% / 10%). These weights are not scientifically validated measurements of fairness or legal compliance, and this score is never used to evaluate individual candidates.';

/**
 * Deterministically computes the overall Inclusivity Score (0–100) from
 * the individual factor sub-scores using the approved rubric weights,
 * rounded to the nearest whole number.
 */
export function calculateWeightedInclusivityScore(
  factors: ScoreFactor[]
): number {
  const weightedTotal = factors.reduce((sum, factor) => {
    const clampedSubScore = Math.max(0, Math.min(100, factor.subScore));
    return sum + (clampedSubScore * factor.weightPercent) / 100;
  }, 0);

  return Math.round(Math.max(0, Math.min(100, weightedTotal)));
}

/**
 * Deterministically builds revised screening criteria from the original
 * submitted text and selected findings. Filters to exact position-validated,
 * non-overlapping spans and applies replacements from highest startIndex to
 * lowest startIndex so earlier character offsets never shift.
 */
export function buildInitialRevisedCriteria(
  originalText: string,
  findings: ScreeningFinding[]
): string {
  if (findings.length === 0) {
    return originalText;
  }

  // 1. Validate exact substring match at the recorded span offsets
  const exactMatches = findings
    .filter(
      (f) =>
        f.startIndex >= 0 &&
        f.endIndex > f.startIndex &&
        f.endIndex <= originalText.length &&
        originalText.slice(f.startIndex, f.endIndex) === f.flaggedText
    )
    .sort((a, b) => a.startIndex - b.startIndex || a.endIndex - b.endIndex);

  // 2. Remove overlapping or duplicate spans safely
  const nonOverlapping: ScreeningFinding[] = [];
  let lastEnd = 0;
  for (const span of exactMatches) {
    if (span.startIndex < lastEnd) {
      continue;
    }
    nonOverlapping.push(span);
    lastEnd = span.endIndex;
  }

  // 3. Apply replacements from highest startIndex to lowest startIndex
  const descending = [...nonOverlapping].sort(
    (a, b) => b.startIndex - a.startIndex
  );

  let revised = originalText;
  for (const span of descending) {
    revised =
      revised.slice(0, span.startIndex) +
      span.recommendedRewrite +
      revised.slice(span.endIndex);
  }

  return revised;
}

export type SingleRewriteResult =
  | { status: 'APPLIED'; updatedText: string }
  | { status: 'AMBIGUOUS'; message: string }
  | { status: 'NOT_FOUND'; message: string };

/**
 * Safely applies a single finding's rewrite inside an already user-edited draft.
 * Rejects repeated/ambiguous matches or missing clauses instead of guessing or appending.
 */
export function applySingleRewriteSafely(
  currentText: string,
  finding: ScreeningFinding
): SingleRewriteResult {
  const target = finding.flaggedText;
  if (!target) {
    return {
      status: 'NOT_FOUND',
      message: 'No flagged text target available to replace.',
    };
  }

  const matches: number[] = [];
  let searchFrom = 0;
  while (searchFrom <= currentText.length - target.length) {
    const idx = currentText.indexOf(target, searchFrom);
    if (idx === -1) break;
    matches.push(idx);
    searchFrom = idx + target.length;
  }

  if (matches.length === 0) {
    return {
      status: 'NOT_FOUND',
      message:
        'This flagged clause was already replaced, modified, or removed in your draft. Review or edit manually below if needed.',
    };
  }

  if (matches.length > 1) {
    return {
      status: 'AMBIGUOUS',
      message: `Found ${matches.length} identical matches for "${target}" in your edited draft. Please review and update the intended occurrence manually to avoid unintended replacements.`,
    };
  }

  const exactIndex = matches[0];
  const updatedText =
    currentText.slice(0, exactIndex) +
    finding.recommendedRewrite +
    currentText.slice(exactIndex + target.length);

  return { status: 'APPLIED', updatedText };
}

