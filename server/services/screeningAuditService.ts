import { z } from 'zod';
import { BRIDGET_RUBRIC_WEIGHTS } from '../config/bridgetSchema.js';
import { getServerEnv } from '../config/env.js';
import { BridgetApiError } from '../utils/apiErrors.js';
import type { ScreeningAuditRequest } from '../validation/requestValidation.js';
import { invokeBridgetGeminiInteractionWithMeta } from './geminiClient.js';

export type GeminiBiasCategory =
  | 'MASCULINE_STEREOTYPE'
  | 'FEMININE_STEREOTYPE'
  | 'PROXY_BARRIER'
  | 'NON_JOB_RELATED_REQUIREMENT'
  | 'SUBJECTIVE_CRITERION';

export type FrontendBiasCategory =
  | 'Gendered Stereotype'
  | 'Proxy Barrier'
  | 'Irrelevant Requirement'
  | 'Subjective Evaluation'
  | 'Unnecessary Qualification';

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type ScoreFactorKey =
  | 'genderedLanguageNeutrality'
  | 'proxyBarrierAbsence'
  | 'roleRelevanceNecessity'
  | 'objectiveCompetencyClarity';

export type ProcessingStatus =
  | 'COMPLETED'
  | 'OUT_OF_SCOPE'
  | 'INSUFFICIENT_INPUT';

export type AuditStatus =
  | 'COMPLETED'
  | 'NO_FINDINGS'
  | 'OUT_OF_SCOPE'
  | 'INSUFFICIENT_INPUT';

export const SCORE_DESIGN_DISCLAIMER =
  'This 0–100 score is an indicative design-based assessment calculated using proposed rubric weights (35% / 30% / 25% / 10%). These weights are not scientifically validated measurements of fairness or legal compliance, and this score is never used to evaluate individual candidates.';

export const SERVER_RUBRIC_FACTORS: ReadonlyArray<{
  key: ScoreFactorKey;
  label: string;
  weightPercent: number;
}> = [
  {
    key: 'genderedLanguageNeutrality',
    label: 'Gendered Language Neutrality',
    weightPercent: BRIDGET_RUBRIC_WEIGHTS.genderedLanguageNeutrality,
  },
  {
    key: 'proxyBarrierAbsence',
    label: 'Proxy Barrier Absence',
    weightPercent: BRIDGET_RUBRIC_WEIGHTS.proxyBarrierAbsence,
  },
  {
    key: 'roleRelevanceNecessity',
    label: 'Role Relevance and Necessity',
    weightPercent: BRIDGET_RUBRIC_WEIGHTS.roleRelevanceNecessity,
  },
  {
    key: 'objectiveCompetencyClarity',
    label: 'Objective Competency Clarity',
    weightPercent: BRIDGET_RUBRIC_WEIGHTS.objectiveCompetencyClarity,
  },
];

const BIAS_CATEGORY_MAP: Record<GeminiBiasCategory, FrontendBiasCategory> = {
  MASCULINE_STEREOTYPE: 'Gendered Stereotype',
  FEMININE_STEREOTYPE: 'Gendered Stereotype',
  PROXY_BARRIER: 'Proxy Barrier',
  NON_JOB_RELATED_REQUIREMENT: 'Irrelevant Requirement',
  SUBJECTIVE_CRITERION: 'Subjective Evaluation',
};

const RISK_RANK: Record<RiskLevel, number> = {
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

function normalizeAuditEnumToken(value: unknown): unknown {
  return typeof value === 'string'
    ? value.trim().toUpperCase().replace(/[\s-]+/g, '_')
    : value;
}

const ValidSubScoreSchema = z
  .number()
  .finite()
  .min(0, 'Factor subScore must be at least 0.')
  .max(100, 'Factor subScore must be at most 100.');

const GeminiFactorScoreSchema = z.object({
  subScore: ValidSubScoreSchema,
  weightPercent: z
    .number()
    .finite()
    .nullish()
    .transform((v) => v ?? 0),
  justification: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || 'Evaluated against rubric criteria.'),
});

const GeminiScoreBreakdownSchema = z.object({
  genderedLanguageNeutrality: GeminiFactorScoreSchema,
  proxyBarrierAbsence: GeminiFactorScoreSchema,
  roleRelevanceNecessity: GeminiFactorScoreSchema,
  objectiveCompetencyClarity: GeminiFactorScoreSchema,
});

const GeminiScreeningFindingSchema = z.object({
  id: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || 'pending'),
  flaggedText: z.string().min(1),
  biasCategory: z.preprocess(
    normalizeAuditEnumToken,
    z.enum([
      'MASCULINE_STEREOTYPE',
      'FEMININE_STEREOTYPE',
      'PROXY_BARRIER',
      'NON_JOB_RELATED_REQUIREMENT',
      'SUBJECTIVE_CRITERION',
    ])
  ),
  riskLevel: z.preprocess(normalizeAuditEnumToken, z.enum(['LOW', 'MEDIUM', 'HIGH'])),
  explanation: z.string().trim().min(1),
  uncertaintyNote: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  recommendedRewrite: z.string().trim().min(1),
  rewriteRationale: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || 'Focuses on objective, job-related skills.'),
});

const GeminiScreeningAuditResultSchema = z.object({
  inclusivityScore: z
    .number()
    .finite()
    .nullish()
    .transform((v) => v ?? 0),
  scoreDisclaimer: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  scoreBreakdown: GeminiScoreBreakdownSchema,
  screeningFindings: z.array(GeminiScreeningFindingSchema),
  revisedScreeningCriteria: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
});

const GeminiScreeningAuditEnvelopeSchema = z.object({
  taskType: z.preprocess(
    normalizeAuditEnumToken,
    z.enum(['RESUME_ANONYMIZATION', 'SCREENING_AUDIT'])
  ),
  processingStatus: z.preprocess(
    normalizeAuditEnumToken,
    z.enum(['COMPLETED', 'OUT_OF_SCOPE', 'INSUFFICIENT_INPUT'])
  ),
  generalFeedback: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  anonymizationResult: z.unknown().optional(),
  screeningAuditResult: GeminiScreeningAuditResultSchema.nullish(),
});

export type RawGeminiScreeningFinding = z.infer<
  typeof GeminiScreeningFindingSchema
>;

export interface ValidatedScoreFactor {
  key: ScoreFactorKey;
  label: string;
  weightPercent: number;
  subScore: number;
  justification: string;
}

export interface ValidatedScreeningFinding {
  id: string;
  flaggedText: string;
  startIndex: number;
  endIndex: number;
  biasCategory: FrontendBiasCategory;
  riskLevel: RiskLevel;
  explanation: string;
  uncertaintyNote: string;
  recommendedRewrite: string;
  rewriteRationale: string;
}

export interface AuditValidationSummary {
  rawModelFindings: number;
  validatedFindings: number;
  excludedNotFound: number;
  excludedAmbiguousRepeated: number;
  excludedDuplicate: number;
  excludedOverlapping: number;
}

export interface ScreeningAuditApiResponse {
  taskType: 'SCREENING_AUDIT';
  processingStatus: ProcessingStatus;
  auditStatus: AuditStatus;
  generalFeedback: string;
  model: string;
  roleContextUsed: boolean;
  screeningAuditResult: {
    inclusivityScore: number;
    scoreDisclaimer: string;
    scoreBreakdown: ValidatedScoreFactor[];
    findings: ValidatedScreeningFinding[];
    originalCriteriaSnapshot: string;
    suggestedRevisedCriteria: string;
  };
  validationSummary: AuditValidationSummary;
}

interface TextOccurrence {
  startIndex: number;
  endIndex: number;
}

interface CandidateFinding {
  raw: RawGeminiScreeningFinding;
  startIndex: number;
  endIndex: number;
}

/**
 * Server-side equivalent of `calculateWeightedInclusivityScore` from
 * `src/utils/inclusivityScoring.ts`. Uses the approved 35/30/25/10 weights
 * (verified totaling 100%) and rounds to the nearest whole integer.
 */
export function calculateServerWeightedInclusivityScore(
  factors: ReadonlyArray<{ subScore: number; weightPercent: number }>
): number {
  const totalWeight = factors.reduce((sum, f) => sum + f.weightPercent, 0);
  if (totalWeight !== 100) {
    throw new BridgetApiError(
      'INTERNAL_SERVER_ERROR',
      500,
      'Rubric factor weights must total 100%.'
    );
  }

  for (const factor of factors) {
    if (
      typeof factor.subScore !== 'number' ||
      !Number.isFinite(factor.subScore) ||
      factor.subScore < 0 ||
      factor.subScore > 100
    ) {
      throw new BridgetApiError(
        'INVALID_AI_RESPONSE',
        500,
        'The Gemini service returned an invalid factor score outside the 0–100 range.'
      );
    }
  }

  const weightedTotal = factors.reduce((sum, factor) => {
    const clampedSubScore = Math.max(0, Math.min(100, factor.subScore));
    return sum + (clampedSubScore * factor.weightPercent) / 100;
  }, 0);

  return Math.round(Math.max(0, Math.min(100, weightedTotal)));
}

/**
 * Server-side equivalent of `buildInitialRevisedCriteria` from
 * `src/utils/inclusivityScoring.ts`. Applies validated non-overlapping
 * suggestions from highest startIndex to lowest startIndex so original text
 * outside flagged spans remains untouched.
 */
export function buildServerSuggestedRevisedCriteria(
  originalText: string,
  findings: ReadonlyArray<ValidatedScreeningFinding>
): string {
  if (findings.length === 0) {
    return originalText;
  }

  const exactMatches = findings
    .filter(
      (f) =>
        f.startIndex >= 0 &&
        f.endIndex > f.startIndex &&
        f.endIndex <= originalText.length &&
        originalText.slice(f.startIndex, f.endIndex) === f.flaggedText
    )
    .sort((a, b) => a.startIndex - b.startIndex || a.endIndex - b.endIndex);

  const nonOverlapping: ValidatedScreeningFinding[] = [];
  let lastEnd = 0;
  for (const span of exactMatches) {
    if (span.startIndex < lastEnd) {
      continue;
    }
    nonOverlapping.push(span);
    lastEnd = span.endIndex;
  }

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

function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}

/**
 * Finds all verbatim occurrences of target inside text, enforcing ASCII word
 * boundaries on alphanumeric edges so short words do not match inside longer words.
 */
export function findExactCriteriaOccurrences(
  text: string,
  target: string
): TextOccurrence[] {
  if (!target || target.length === 0) {
    return [];
  }

  const checkLeftBoundary = isWordChar(target[0]);
  const checkRightBoundary = isWordChar(target[target.length - 1]);
  const results: TextOccurrence[] = [];

  let searchFrom = 0;
  while (searchFrom <= text.length - target.length) {
    const idx = text.indexOf(target, searchFrom);
    if (idx === -1) break;

    const end = idx + target.length;
    const leftOk =
      !checkLeftBoundary || idx === 0 || !isWordChar(text[idx - 1]);
    const rightOk =
      !checkRightBoundary || end === text.length || !isWordChar(text[end]);

    if (leftOk && rightOk) {
      results.push({ startIndex: idx, endIndex: end });
    }

    searchFrom = idx + 1;
  }

  return results;
}

const CONTEXT_STOPWORDS = new Set([
  'about',
  'after',
  'also',
  'before',
  'being',
  'between',
  'could',
  'criteria',
  'candidate',
  'candidates',
  'during',
  'should',
  'their',
  'there',
  'these',
  'those',
  'through',
  'under',
  'where',
  'which',
  'while',
  'with',
  'would',
  'applicant',
  'applicants',
  'must',
  'require',
  'required',
  'requirement',
  'requirements',
  'role',
  'screening',
]);

function extractContextTokens(text: string): Set<string> {
  const tokens = text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [];
  const filtered = new Set<string>();
  for (const token of tokens) {
    if (!CONTEXT_STOPWORDS.has(token)) {
      filtered.add(token);
    }
  }
  return filtered;
}

type FindingDisambiguationResult =
  | { kind: 'MATCHED'; occurrence: TextOccurrence }
  | { kind: 'AMBIGUOUS'; reason: string };

/**
 * Attempts to disambiguate a repeated flaggedText occurrence using surrounding
 * contextual anchors referenced in explanation, uncertaintyNote, or rewriteRationale.
 * Never guesses when context is missing or tied across occurrences.
 */
export function disambiguateRepeatedFinding(
  criteriaText: string,
  finding: RawGeminiScreeningFinding,
  occurrences: TextOccurrence[]
): FindingDisambiguationResult {
  const commentaryText = [
    finding.explanation,
    finding.uncertaintyNote,
    finding.rewriteRationale,
  ]
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!commentaryText) {
    return {
      kind: 'AMBIGUOUS',
      reason:
        'Repeated flagged phrase had no contextual commentary to identify a unique occurrence.',
    };
  }

  const flaggedTokens = extractContextTokens(finding.flaggedText);
  const commentaryLower = commentaryText.toLowerCase();
  const commentaryTokens = extractContextTokens(commentaryText);
  const windowRadius = 120;

  // Build per-occurrence surrounding context windows bounded to the occurrence's line
  // (when line breaks exist) so neighboring questions do not bleed into each other.
  const occurrenceWindows = occurrences.map((occ) => {
    const prevNewline = criteriaText.lastIndexOf('\n', occ.startIndex - 1);
    const nextNewline = criteriaText.indexOf('\n', occ.endIndex);
    const lineStart = prevNewline === -1 ? 0 : prevNewline + 1;
    const lineEnd = nextNewline === -1 ? criteriaText.length : nextNewline;

    const winStart = Math.max(lineStart, occ.startIndex - windowRadius);
    const winEnd = Math.min(lineEnd, occ.endIndex + windowRadius);
    const leftText = criteriaText.slice(winStart, occ.startIndex);
    const rightText = criteriaText.slice(occ.endIndex, winEnd);
    const surroundingOnly = `${leftText} ${rightText}`;
    const tokens = extractContextTokens(surroundingOnly);
    for (const ft of flaggedTokens) {
      tokens.delete(ft);
    }
    return {
      occ,
      leftNormalized: leftText.replace(/\s+/g, ' ').trim().toLowerCase(),
      rightNormalized: rightText.replace(/\s+/g, ' ').trim().toLowerCase(),
      tokens,
    };
  });

  // Identify tokens unique to a subset of occurrences rather than shared by all
  const tokenFrequency = new Map<string, number>();
  for (const win of occurrenceWindows) {
    for (const token of win.tokens) {
      tokenFrequency.set(token, (tokenFrequency.get(token) ?? 0) + 1);
    }
  }

  const scored = occurrenceWindows.map((win) => {
    let score = 0;

    // 1. Distinguishing single tokens appearing in commentary
    for (const token of win.tokens) {
      if (
        (tokenFrequency.get(token) ?? 0) < occurrenceWindows.length &&
        commentaryTokens.has(token)
      ) {
        score += 2;
      }
    }

    // 2. Direct multi-word surrounding anchor substrings (e.g. section/label names)
    const sideFragments = [win.leftNormalized, win.rightNormalized];
    for (const side of sideFragments) {
      const words = side.split(/\s+/).filter((w) => w.length >= 2);
      for (let i = 0; i <= words.length - 2; i++) {
        const bigram = `${words[i]} ${words[i + 1]}`;
        if (
          bigram.length >= 8 &&
          !finding.flaggedText.toLowerCase().includes(bigram) &&
          commentaryLower.includes(bigram)
        ) {
          score += 5;
        }
      }
    }

    return { occ: win.occ, score };
  });

  scored.sort((a, b) => b.score - a.score);

  if (scored[0].score === 0) {
    return {
      kind: 'AMBIGUOUS',
      reason:
        'Repeated flagged phrase did not include distinguishing context to match a single occurrence.',
    };
  }

  if (scored.length > 1 && scored[0].score === scored[1].score) {
    return {
      kind: 'AMBIGUOUS',
      reason:
        'Repeated flagged phrase matched multiple occurrences equally and requires manual review.',
    };
  }

  return { kind: 'MATCHED', occurrence: scored[0].occ };
}

/**
 * Validates raw Gemini screening findings against the original submitted
 * screening criteria, rejecting hallucinated/nonexistent text, unresolvable
 * ambiguous repeated matches, duplicates, and overlaps.
 */
export function resolveAndValidateFindings(
  criteriaText: string,
  rawFindings: RawGeminiScreeningFinding[]
): {
  findings: ValidatedScreeningFinding[];
  validationSummary: AuditValidationSummary;
} {
  const candidates: CandidateFinding[] = [];
  let excludedNotFound = 0;
  let excludedAmbiguousRepeated = 0;
  let excludedDuplicate = 0;
  let excludedOverlapping = 0;

  for (const raw of rawFindings) {
    if (raw.flaggedText.trim().length === 0) {
      excludedNotFound += 1;
      continue;
    }

    const occurrences = findExactCriteriaOccurrences(
      criteriaText,
      raw.flaggedText
    );
    if (occurrences.length === 0) {
      excludedNotFound += 1;
      continue;
    }

    if (occurrences.length === 1) {
      candidates.push({
        raw,
        startIndex: occurrences[0].startIndex,
        endIndex: occurrences[0].endIndex,
      });
      continue;
    }

    const disambiguation = disambiguateRepeatedFinding(
      criteriaText,
      raw,
      occurrences
    );
    if (disambiguation.kind === 'AMBIGUOUS') {
      excludedAmbiguousRepeated += 1;
      continue;
    }

    candidates.push({
      raw,
      startIndex: disambiguation.occurrence.startIndex,
      endIndex: disambiguation.occurrence.endIndex,
    });
  }

  // Prioritize higher risk and longer spans before resolving duplicates/overlaps
  candidates.sort((a, b) => {
    const riskDiff = RISK_RANK[b.raw.riskLevel] - RISK_RANK[a.raw.riskLevel];
    if (riskDiff !== 0) return riskDiff;

    const lenDiff = b.endIndex - b.startIndex - (a.endIndex - a.startIndex);
    if (lenDiff !== 0) return lenDiff;

    return a.startIndex - b.startIndex;
  });

  const accepted: ValidatedScreeningFinding[] = [];

  for (const candidate of candidates) {
    const { startIndex, endIndex, raw } = candidate;

    if (
      startIndex < 0 ||
      endIndex <= startIndex ||
      endIndex > criteriaText.length ||
      criteriaText.slice(startIndex, endIndex) !== raw.flaggedText
    ) {
      excludedNotFound += 1;
      continue;
    }

    const isExactDuplicate = accepted.some(
      (item) => item.startIndex === startIndex && item.endIndex === endIndex
    );
    if (isExactDuplicate) {
      excludedDuplicate += 1;
      continue;
    }

    const overlapsExisting = accepted.some(
      (item) => startIndex < item.endIndex && endIndex > item.startIndex
    );
    if (overlapsExisting) {
      excludedOverlapping += 1;
      continue;
    }

    accepted.push({
      id: raw.id,
      flaggedText: raw.flaggedText,
      startIndex,
      endIndex,
      biasCategory: BIAS_CATEGORY_MAP[raw.biasCategory],
      riskLevel: raw.riskLevel,
      explanation: raw.explanation,
      uncertaintyNote: raw.uncertaintyNote,
      recommendedRewrite: raw.recommendedRewrite,
      rewriteRationale: raw.rewriteRationale,
    });
  }

  accepted.sort((a, b) => a.startIndex - b.startIndex);
  const finalized = accepted.map((item, idx) => ({
    ...item,
    id: `finding_${idx + 1}_${item.startIndex}`,
  }));

  return {
    findings: finalized,
    validationSummary: {
      rawModelFindings: rawFindings.length,
      validatedFindings: finalized.length,
      excludedNotFound,
      excludedAmbiguousRepeated,
      excludedDuplicate,
      excludedOverlapping,
    },
  };
}

/**
 * Validates Gemini's raw SCREENING_AUDIT JSON response, recalculates the
 * overall weighted score deterministically on the server, validates every
 * finding's exact character span, and ensures anonymizationResult is absent.
 */
export function buildValidatedScreeningAuditResponse(
  request: ScreeningAuditRequest,
  rawModelPayload: unknown,
  modelName: string
): ScreeningAuditApiResponse {
  const parsed = GeminiScreeningAuditEnvelopeSchema.safeParse(rawModelPayload);
  if (!parsed.success) {
    const issueSummaries = parsed.error.issues.slice(0, 6).map((issue) => {
      const p = issue.path.length > 0 ? issue.path.join('.') : 'root';
      return `${p}:${issue.code}`;
    });
    const topKeys =
      typeof rawModelPayload === 'object' &&
      rawModelPayload !== null &&
      !Array.isArray(rawModelPayload)
        ? Object.keys(rawModelPayload as Record<string, unknown>).join(',')
        : typeof rawModelPayload;
    console.warn(
      '[Bridget Gemini Validation Error]:',
      JSON.stringify({
        taskType: 'SCREENING_AUDIT',
        stage: 'schema_validation',
        topKeys,
        issues: issueSummaries,
      })
    );
    throw new BridgetApiError(
      'INVALID_AI_RESPONSE',
      500,
      'The Gemini service returned an unexpected screening audit response structure.',
      ['stage=schema_validation', `topKeys=${topKeys}`, ...issueSummaries]
    );
  }

  const envelope = parsed.data;

  if (envelope.taskType !== 'SCREENING_AUDIT') {
    console.warn(
      '[Bridget Gemini Validation Error]:',
      JSON.stringify({
        taskType: 'SCREENING_AUDIT',
        stage: 'task_mismatch',
        returnedTaskType: envelope.taskType,
      })
    );
    throw new BridgetApiError(
      'INVALID_AI_RESPONSE',
      500,
      'The Gemini service returned a mismatched task type.',
      [`stage=task_mismatch`, `taskType=${envelope.taskType}`]
    );
  }

  const hasPopulatedAnonymization =
    envelope.anonymizationResult !== undefined &&
    envelope.anonymizationResult !== null &&
    !(
      typeof envelope.anonymizationResult === 'object' &&
      !Array.isArray(envelope.anonymizationResult) &&
      Object.keys(envelope.anonymizationResult).length === 0
    );

  if (hasPopulatedAnonymization) {
    console.warn(
      '[Bridget Gemini Validation Error]:',
      JSON.stringify({
        taskType: 'SCREENING_AUDIT',
        stage: 'unexpected_anonymization_result',
      })
    );
    throw new BridgetApiError(
      'INVALID_AI_RESPONSE',
      500,
      'The Gemini service populated resume anonymization data on a screening audit request.',
      ['stage=unexpected_anonymization_result']
    );
  }

  const roleContextUsed =
    Boolean(request.roleContext?.jobTitle?.trim()) ||
    Boolean(request.roleContext?.mainResponsibilities?.trim());

  if (envelope.processingStatus !== 'COMPLETED') {
    return {
      taskType: 'SCREENING_AUDIT',
      processingStatus: envelope.processingStatus,
      auditStatus: envelope.processingStatus,
      generalFeedback: envelope.generalFeedback,
      model: modelName,
      roleContextUsed,
      screeningAuditResult: {
        inclusivityScore: 0,
        scoreDisclaimer: SCORE_DESIGN_DISCLAIMER,
        scoreBreakdown: [],
        findings: [],
        originalCriteriaSnapshot: request.text,
        suggestedRevisedCriteria: request.text,
      },
      validationSummary: {
        rawModelFindings: 0,
        validatedFindings: 0,
        excludedNotFound: 0,
        excludedAmbiguousRepeated: 0,
        excludedDuplicate: 0,
        excludedOverlapping: 0,
      },
    };
  }

  if (!envelope.screeningAuditResult) {
    throw new BridgetApiError(
      'INVALID_AI_RESPONSE',
      500,
      'The Gemini service completed processing without returning screening audit results.'
    );
  }

  const rawResult = envelope.screeningAuditResult;

  // Map factor breakdown using fixed approved server weights (35 / 30 / 25 / 10)
  const scoreBreakdown: ValidatedScoreFactor[] = SERVER_RUBRIC_FACTORS.map(
    (def) => {
      const modelFactor = rawResult.scoreBreakdown[def.key];
      return {
        key: def.key,
        label: def.label,
        weightPercent: def.weightPercent,
        subScore: modelFactor.subScore,
        justification: modelFactor.justification,
      };
    }
  );

  // Recalculate overall score deterministically (never trust model's total)
  const inclusivityScore =
    calculateServerWeightedInclusivityScore(scoreBreakdown);

  const { findings, validationSummary } = resolveAndValidateFindings(
    request.text,
    rawResult.screeningFindings
  );

  const suggestedRevisedCriteria = buildServerSuggestedRevisedCriteria(
    request.text,
    findings
  );

  let generalFeedback = envelope.generalFeedback.trim();
  if (validationSummary.excludedAmbiguousRepeated > 0) {
    const count = validationSummary.excludedAmbiguousRepeated;
    const ambiguityNote = `${count} repeated flagged phrase${
      count === 1 ? '' : 's'
    } had ambiguous context and ${
      count === 1 ? 'was' : 'were'
    } excluded from automated highlighting for manual review.`;
    generalFeedback = generalFeedback
      ? `${generalFeedback} ${ambiguityNote}`
      : ambiguityNote;
  }

  const auditStatus: AuditStatus =
    findings.length === 0 ? 'NO_FINDINGS' : 'COMPLETED';

  return {
    taskType: 'SCREENING_AUDIT',
    processingStatus: 'COMPLETED',
    auditStatus,
    generalFeedback,
    model: modelName,
    roleContextUsed,
    screeningAuditResult: {
      inclusivityScore,
      scoreDisclaimer: SCORE_DESIGN_DISCLAIMER,
      scoreBreakdown,
      findings,
      originalCriteriaSnapshot: request.text,
      suggestedRevisedCriteria,
    },
    validationSummary,
  };
}

export type ScreeningAuditGeminiInvoker = (
  request: ScreeningAuditRequest
) => Promise<unknown>;

/**
 * Executes end-to-end server-side screening criteria analysis via Gemini and
 * deterministically validates findings and weighted scores. Never falls back to
 * simulated results on Gemini errors.
 */
export async function auditScreeningCriteriaWithGemini(
  request: ScreeningAuditRequest,
  invokeGemini?: ScreeningAuditGeminiInvoker
): Promise<ScreeningAuditApiResponse> {
  const { geminiModel } = getServerEnv();
  if (!invokeGemini) {
    const result = await invokeBridgetGeminiInteractionWithMeta(request);
    return buildValidatedScreeningAuditResponse(
      request,
      result.payload,
      result.model
    );
  }
  const rawModelPayload = await invokeGemini(request);
  return buildValidatedScreeningAuditResponse(
    request,
    rawModelPayload,
    geminiModel
  );
}
