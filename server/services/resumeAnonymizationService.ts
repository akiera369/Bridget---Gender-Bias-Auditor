import { z } from 'zod';
import { invokeBridgetGeminiInteractionWithMeta } from './geminiClient.js';
import { getServerEnv } from '../config/env.js';
import { BridgetApiError } from '../utils/apiErrors.js';
import type { ResumeAnonymizationRequest } from '../validation/requestValidation.js';

export type IdentifierCategory =
  | 'NAME'
  | 'HONORIFIC'
  | 'GENDERED_PRONOUN'
  | 'CONTACT_INFO';

export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export type ReplacementPlaceholder =
  | '[CANDIDATE_NAME]'
  | '[HONORIFIC]'
  | '[PRONOUN]'
  | '[CONTACT_INFO]';

export type ProcessingStatus =
  | 'COMPLETED'
  | 'OUT_OF_SCOPE'
  | 'INSUFFICIENT_INPUT';

const CATEGORY_PLACEHOLDER_MAP: Record<
  IdentifierCategory,
  ReplacementPlaceholder
> = {
  NAME: '[CANDIDATE_NAME]',
  HONORIFIC: '[HONORIFIC]',
  GENDERED_PRONOUN: '[PRONOUN]',
  CONTACT_INFO: '[CONTACT_INFO]',
};

const CONFIDENCE_RANK: Record<ConfidenceLevel, number> = {
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

function normalizeEnumToken(value: unknown): unknown {
  return typeof value === 'string'
    ? value.trim().toUpperCase().replace(/[\s-]+/g, '_')
    : value;
}

const PROHIBITED_ANONYMIZATION_RESULT_KEYS = [
  'anonymizedResume',
  'anonymizedText',
  'rewrittenResume',
  'redactedResume',
  'fullText',
] as const;

const GeminiDetectedIdentifierSchema = z.object({
  id: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || 'pending'),
  originalText: z.string().min(1),
  category: z.preprocess(
    normalizeEnumToken,
    z.enum(['NAME', 'HONORIFIC', 'GENDERED_PRONOUN', 'CONTACT_INFO'])
  ),
  replacementPlaceholder: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  contextSnippet: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  confidence: z.preprocess(normalizeEnumToken, z.enum(['HIGH', 'MEDIUM', 'LOW'])),
  rationale: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || 'Flagged for human review.'),
});

const GeminiAnonymizationResultSchema = z
  .object({
    detectedIdentifiers: z.array(GeminiDetectedIdentifierSchema),
    preservedContentSummary: z
      .string()
      .nullish()
      .transform((v) => v ?? ''),
  })
  .passthrough()
  .superRefine((val, ctx) => {
    for (const prohibitedKey of PROHIBITED_ANONYMIZATION_RESULT_KEYS) {
      if (prohibitedKey in val && val[prohibitedKey] !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [prohibitedKey],
          message: `Prohibited full-text field "${prohibitedKey}" is not allowed.`,
        });
      }
    }
  });

const GeminiAnonymizationEnvelopeSchema = z.object({
  taskType: z.preprocess(
    normalizeEnumToken,
    z.enum(['RESUME_ANONYMIZATION', 'SCREENING_AUDIT'])
  ),
  processingStatus: z.preprocess(
    normalizeEnumToken,
    z.enum(['COMPLETED', 'OUT_OF_SCOPE', 'INSUFFICIENT_INPUT'])
  ),
  generalFeedback: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  anonymizationResult: GeminiAnonymizationResultSchema.nullish(),
  screeningAuditResult: z.unknown().optional(),
});

export type RawGeminiDetectedIdentifier = z.infer<
  typeof GeminiDetectedIdentifierSchema
>;

export interface ValidatedDetectedIdentifier {
  id: string;
  originalText: string;
  category: IdentifierCategory;
  replacementPlaceholder: ReplacementPlaceholder;
  startIndex: number;
  endIndex: number;
  contextSnippet: string;
  confidence: ConfidenceLevel;
  rationale: string;
  isAmbiguous: boolean;
  approved: boolean;
}

export interface AnonymizationValidationSummary {
  rawModelDetections: number;
  validatedDetections: number;
  ambiguousReviewRequired: number;
  excludedNotFound: number;
  excludedUnselectedCategory: number;
  excludedAmbiguousRepeated: number;
  excludedDuplicate: number;
  excludedOverlapping: number;
}

export interface ResumeAnonymizationApiResponse {
  taskType: 'RESUME_ANONYMIZATION';
  processingStatus: ProcessingStatus;
  generalFeedback: string;
  model: string;
  anonymizationResult: {
    detectedIdentifiers: ValidatedDetectedIdentifier[];
    preservedContentSummary: string;
  };
  validationSummary: AnonymizationValidationSummary;
}

interface TextOccurrence {
  startIndex: number;
  endIndex: number;
}

interface CandidateDetection {
  raw: RawGeminiDetectedIdentifier;
  startIndex: number;
  endIndex: number;
  isAmbiguous: boolean;
  rationale: string;
}

function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}

/**
 * Finds all verbatim occurrences of target inside text, enforcing word boundaries
 * whenever target begins or ends with an ASCII word character so short pronouns
 * or names do not match inside unrelated words (e.g. "he" inside "the").
 */
export function findExactOccurrences(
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
    if (idx === -1) {
      break;
    }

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

function buildVerifiedContextSnippet(
  text: string,
  startIndex: number,
  endIndex: number
): string {
  const padding = 28;
  const snippetStart = Math.max(0, startIndex - padding);
  const snippetEnd = Math.min(text.length, endIndex + padding);
  const prefix = snippetStart > 0 ? '...' : '';
  const suffix = snippetEnd < text.length ? '...' : '';
  return `${prefix}${text.slice(snippetStart, snippetEnd).replace(/\n+/g, ' ')}${suffix}`;
}

function normalizeSnippetText(snippet: string): string {
  return snippet
    .replace(/^(\.\.\.|…)+\s*/g, '')
    .replace(/\s*(\.\.\.|…)+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

type DisambiguationResult =
  | { kind: 'MATCHED'; occurrence: TextOccurrence }
  | { kind: 'AMBIGUOUS'; reason: string };

/**
 * Uses contextSnippet to resolve a repeated originalText to a single unique
 * occurrence in resumeText. Never guesses when context is missing or tied.
 */
export function disambiguateRepeatedOccurrence(
  resumeText: string,
  originalText: string,
  contextSnippet: string,
  occurrences: TextOccurrence[]
): DisambiguationResult {
  const cleanedSnippet = normalizeSnippetText(contextSnippet);
  if (!cleanedSnippet) {
    return {
      kind: 'AMBIGUOUS',
      reason:
        'Repeated identifier had no context snippet to determine which occurrence to redact.',
    };
  }

  // Locate occurrences of originalText inside the cleaned contextSnippet
  const snippetPlacements: Array<{ left: string; right: string }> = [];
  let pos = 0;
  while (pos <= cleanedSnippet.length - originalText.length) {
    const idx = cleanedSnippet.indexOf(originalText, pos);
    if (idx === -1) break;
    const left = cleanedSnippet.slice(0, idx).replace(/\s+/g, ' ');
    const right = cleanedSnippet
      .slice(idx + originalText.length)
      .replace(/\s+/g, ' ');
    const surroundingChars = (left + right).replace(/\s+/g, '');
    if (surroundingChars.length >= 4) {
      snippetPlacements.push({ left, right });
    }
    pos = idx + 1;
  }

  if (snippetPlacements.length === 0) {
    return {
      kind: 'AMBIGUOUS',
      reason:
        'Repeated identifier lacked sufficient surrounding context to distinguish occurrences.',
    };
  }

  const scored: Array<{ occurrence: TextOccurrence; score: number }> = [];
  const windowRadius = 160;

  for (const occ of occurrences) {
    const winStart = Math.max(0, occ.startIndex - windowRadius);
    const winEnd = Math.min(resumeText.length, occ.endIndex + windowRadius);
    const leftWindow = resumeText
      .slice(winStart, occ.startIndex)
      .replace(/\s+/g, ' ')
      .toLowerCase();
    const rightWindow = resumeText
      .slice(occ.endIndex, winEnd)
      .replace(/\s+/g, ' ')
      .toLowerCase();

    let bestPlacementScore = 0;

    for (const placement of snippetPlacements) {
      const targetLeft = placement.left.trimStart().toLowerCase();
      const targetRight = placement.right.trimEnd().toLowerCase();

      const leftMatches =
        targetLeft.length === 0 || leftWindow.endsWith(targetLeft);
      const rightMatches =
        targetRight.length === 0 || rightWindow.startsWith(targetRight);

      if (leftMatches && rightMatches) {
        const score =
          targetLeft.replace(/\s+/g, '').length +
          targetRight.replace(/\s+/g, '').length;
        if (score > bestPlacementScore) {
          bestPlacementScore = score;
        }
      }
    }

    if (bestPlacementScore >= 4) {
      scored.push({ occurrence: occ, score: bestPlacementScore });
    }
  }

  if (scored.length === 0) {
    return {
      kind: 'AMBIGUOUS',
      reason:
        'Context snippet for repeated identifier did not match any single occurrence reliably.',
    };
  }

  scored.sort((a, b) => b.score - a.score);

  if (scored.length > 1 && scored[0].score === scored[1].score) {
    return {
      kind: 'AMBIGUOUS',
      reason:
        'Context snippet matched multiple identical occurrences equally; manual review is required.',
    };
  }

  return { kind: 'MATCHED', occurrence: scored[0].occurrence };
}

/**
 * Validates raw Gemini detection records against the original resume text and
 * selected categories, producing deterministic non-overlapping spans and
 * preserving user approval control (`approved: false` on every item).
 */
export function resolveAndValidateDetections(
  resumeText: string,
  selectedCategories: IdentifierCategory[],
  rawDetections: RawGeminiDetectedIdentifier[]
): {
  detectedIdentifiers: ValidatedDetectedIdentifier[];
  validationSummary: AnonymizationValidationSummary;
} {
  const selectedSet = new Set<IdentifierCategory>(selectedCategories);
  const candidates: CandidateDetection[] = [];

  let excludedUnselectedCategory = 0;
  let excludedNotFound = 0;
  let excludedAmbiguousRepeated = 0;
  let excludedDuplicate = 0;
  let excludedOverlapping = 0;

  for (const raw of rawDetections) {
    if (!selectedSet.has(raw.category)) {
      excludedUnselectedCategory += 1;
      continue;
    }

    if (raw.originalText.trim().length === 0) {
      excludedNotFound += 1;
      continue;
    }

    const occurrences = findExactOccurrences(resumeText, raw.originalText);
    if (occurrences.length === 0) {
      excludedNotFound += 1;
      continue;
    }

    if (occurrences.length === 1) {
      const occ = occurrences[0];
      candidates.push({
        raw,
        startIndex: occ.startIndex,
        endIndex: occ.endIndex,
        isAmbiguous: raw.confidence === 'LOW',
        rationale: raw.rationale,
      });
      continue;
    }

    const disambiguation = disambiguateRepeatedOccurrence(
      resumeText,
      raw.originalText,
      raw.contextSnippet,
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
      isAmbiguous: raw.confidence === 'LOW',
      rationale: raw.rationale,
    });
  }

  // Prioritize higher-confidence and longer spans before eliminating duplicates/overlaps
  candidates.sort((a, b) => {
    const confDiff =
      CONFIDENCE_RANK[b.raw.confidence] - CONFIDENCE_RANK[a.raw.confidence];
    if (confDiff !== 0) return confDiff;

    const lenDiff =
      b.endIndex - b.startIndex - (a.endIndex - a.startIndex);
    if (lenDiff !== 0) return lenDiff;

    return a.startIndex - b.startIndex;
  });

  const accepted: ValidatedDetectedIdentifier[] = [];

  for (const candidate of candidates) {
    const { startIndex, endIndex, raw } = candidate;

    // Final invariant verification against original text
    if (
      startIndex < 0 ||
      endIndex <= startIndex ||
      endIndex > resumeText.length ||
      resumeText.slice(startIndex, endIndex) !== raw.originalText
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
      originalText: raw.originalText,
      category: raw.category,
      replacementPlaceholder: CATEGORY_PLACEHOLDER_MAP[raw.category],
      startIndex,
      endIndex,
      contextSnippet: buildVerifiedContextSnippet(
        resumeText,
        startIndex,
        endIndex
      ),
      confidence: raw.confidence,
      rationale: candidate.rationale,
      isAmbiguous: candidate.isAmbiguous,
      approved: false,
    });
  }

  // Order spans sequentially in document order with clean deterministic IDs
  accepted.sort((a, b) => a.startIndex - b.startIndex);
  const finalized = accepted.map((item, idx) => ({
    ...item,
    id: `det_${idx + 1}_${item.startIndex}`,
  }));

  const ambiguousInList = finalized.filter((item) => item.isAmbiguous).length;

  return {
    detectedIdentifiers: finalized,
    validationSummary: {
      rawModelDetections: rawDetections.length,
      validatedDetections: finalized.length,
      ambiguousReviewRequired: ambiguousInList + excludedAmbiguousRepeated,
      excludedNotFound,
      excludedUnselectedCategory,
      excludedAmbiguousRepeated,
      excludedDuplicate,
      excludedOverlapping,
    },
  };
}

/**
 * Validates the raw JSON object returned by Gemini and builds the final
 * RESUME_ANONYMIZATION API response, stripping any non-matching task fields.
 */
export function buildValidatedAnonymizationResponse(
  request: ResumeAnonymizationRequest,
  rawModelPayload: unknown,
  modelName: string
): ResumeAnonymizationApiResponse {
  const parsed = GeminiAnonymizationEnvelopeSchema.safeParse(rawModelPayload);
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
        taskType: 'RESUME_ANONYMIZATION',
        stage: 'schema_validation',
        topKeys,
        issues: issueSummaries,
      })
    );
    throw new BridgetApiError(
      'INVALID_AI_RESPONSE',
      500,
      'The Gemini service returned an unexpected response structure.',
      ['stage=schema_validation', `topKeys=${topKeys}`, ...issueSummaries]
    );
  }

  const envelope = parsed.data;

  if (envelope.taskType !== 'RESUME_ANONYMIZATION') {
    console.warn(
      '[Bridget Gemini Validation Error]:',
      JSON.stringify({
        taskType: 'RESUME_ANONYMIZATION',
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

  const hasPopulatedScreeningAudit =
    envelope.screeningAuditResult !== undefined &&
    envelope.screeningAuditResult !== null &&
    !(
      typeof envelope.screeningAuditResult === 'object' &&
      !Array.isArray(envelope.screeningAuditResult) &&
      Object.keys(envelope.screeningAuditResult).length === 0
    );

  if (hasPopulatedScreeningAudit) {
    console.warn(
      '[Bridget Gemini Validation Error]:',
      JSON.stringify({
        taskType: 'RESUME_ANONYMIZATION',
        stage: 'unexpected_screening_audit_result',
      })
    );
    throw new BridgetApiError(
      'INVALID_AI_RESPONSE',
      500,
      'The Gemini service populated screening audit data on a resume anonymization request.',
      ['stage=unexpected_screening_audit_result']
    );
  }

  if (envelope.processingStatus !== 'COMPLETED') {
    return {
      taskType: 'RESUME_ANONYMIZATION',
      processingStatus: envelope.processingStatus,
      generalFeedback: envelope.generalFeedback,
      model: modelName,
      anonymizationResult: {
        detectedIdentifiers: [],
        preservedContentSummary: '',
      },
      validationSummary: {
        rawModelDetections: 0,
        validatedDetections: 0,
        ambiguousReviewRequired: 0,
        excludedNotFound: 0,
        excludedUnselectedCategory: 0,
        excludedAmbiguousRepeated: 0,
        excludedDuplicate: 0,
        excludedOverlapping: 0,
      },
    };
  }

  if (!envelope.anonymizationResult) {
    throw new BridgetApiError(
      'INVALID_AI_RESPONSE',
      500,
      'The Gemini service completed processing without returning anonymization detections.'
    );
  }

  const { detectedIdentifiers, validationSummary } =
    resolveAndValidateDetections(
      request.text,
      request.selectedCategories,
      envelope.anonymizationResult.detectedIdentifiers
    );

  let generalFeedback = envelope.generalFeedback.trim();
  if (validationSummary.excludedAmbiguousRepeated > 0) {
    const count = validationSummary.excludedAmbiguousRepeated;
    const ambiguityNote = `${count} repeated match${
      count === 1 ? '' : 'es'
    } had ambiguous context and ${
      count === 1 ? 'was' : 'were'
    } excluded rather than guessing which occurrence to redact.`;
    generalFeedback = generalFeedback
      ? `${generalFeedback} ${ambiguityNote}`
      : ambiguityNote;
  }

  return {
    taskType: 'RESUME_ANONYMIZATION',
    processingStatus: 'COMPLETED',
    generalFeedback,
    model: modelName,
    anonymizationResult: {
      detectedIdentifiers,
      preservedContentSummary:
        envelope.anonymizationResult.preservedContentSummary,
    },
    validationSummary,
  };
}

export type GeminiInteractionInvoker = (
  request: ResumeAnonymizationRequest
) => Promise<unknown>;

/**
 * Executes end-to-end server-side resume identifier detection via Gemini and
 * validates exact spans against the original resume text. Never falls back to
 * simulated results on Gemini errors.
 */
export async function anonymizeResumeWithGemini(
  request: ResumeAnonymizationRequest,
  invokeGemini?: GeminiInteractionInvoker
): Promise<ResumeAnonymizationApiResponse> {
  const { geminiModel } = getServerEnv();
  if (!invokeGemini) {
    const result = await invokeBridgetGeminiInteractionWithMeta(request);
    return buildValidatedAnonymizationResponse(
      request,
      result.payload,
      result.model
    );
  }
  const rawModelPayload = await invokeGemini(request);
  return buildValidatedAnonymizationResponse(
    request,
    rawModelPayload,
    geminiModel
  );
}
