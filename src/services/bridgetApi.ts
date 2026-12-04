import type {
  AnonymizationProcessingStatus,
  AnonymizationValidationSummary,
  DetectedIdentifier,
  IdentifierCategory,
  ResumeDetectionResponse,
} from '../types/anonymization';
import type {
  AuditProcessingStatus,
  AuditStatus,
  AuditValidationSummary,
  RoleContextInput,
  ScoreFactor,
  ScreeningAuditResult,
  ScreeningFinding,
} from '../types/audit';

export type BridgetClientErrorCode =
  | 'MISSING_API_KEY'
  | 'INVALID_REQUEST'
  | 'UNSUPPORTED_TASK_TYPE'
  | 'GEMINI_API_ERROR'
  | 'RATE_LIMIT_OR_QUOTA'
  | 'INVALID_AI_RESPONSE'
  | 'NOT_FOUND'
  | 'INTERNAL_SERVER_ERROR'
  | 'NETWORK_ERROR';

interface BackendErrorEnvelope {
  error?: {
    code?: unknown;
    message?: unknown;
    details?: unknown;
  };
}

interface BackendAnonymizationApiResponse {
  taskType: 'RESUME_ANONYMIZATION';
  processingStatus: AnonymizationProcessingStatus;
  generalFeedback: string;
  model: string;
  anonymizationResult: {
    detectedIdentifiers: DetectedIdentifier[];
    preservedContentSummary: string;
  };
  validationSummary: AnonymizationValidationSummary;
}

interface BackendAuditApiResponse {
  taskType: 'SCREENING_AUDIT';
  processingStatus: AuditProcessingStatus;
  auditStatus: AuditStatus;
  generalFeedback: string;
  model: string;
  roleContextUsed: boolean;
  screeningAuditResult: {
    inclusivityScore: number;
    scoreDisclaimer: string;
    scoreBreakdown: ScoreFactor[];
    findings: ScreeningFinding[];
    originalCriteriaSnapshot: string;
    suggestedRevisedCriteria: string;
  };
  validationSummary: AuditValidationSummary;
}

export class BridgetClientApiError extends Error {
  public readonly code: BridgetClientErrorCode;
  public readonly statusCode?: number;
  public readonly retryable: boolean;

  constructor(
    code: BridgetClientErrorCode,
    message: string,
    statusCode?: number,
    retryable = true
  ) {
    super(message);
    this.name = 'BridgetClientApiError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

const KNOWN_ERROR_CODES = new Set<BridgetClientErrorCode>([
  'MISSING_API_KEY',
  'INVALID_REQUEST',
  'UNSUPPORTED_TASK_TYPE',
  'GEMINI_API_ERROR',
  'RATE_LIMIT_OR_QUOTA',
  'INVALID_AI_RESPONSE',
  'NOT_FOUND',
  'INTERNAL_SERVER_ERROR',
]);

const VALID_PROCESSING_STATUSES = new Set([
  'COMPLETED',
  'OUT_OF_SCOPE',
  'INSUFFICIENT_INPUT',
]);

const VALID_AUDIT_STATUSES = new Set([
  'COMPLETED',
  'NO_FINDINGS',
  'OUT_OF_SCOPE',
  'INSUFFICIENT_INPUT',
]);

function throwInvalidAiResponse(): never {
  const mapped = mapApiErrorToUserMessage('INVALID_AI_RESPONSE', 502);
  throw new BridgetClientApiError(
    'INVALID_AI_RESPONSE',
    mapped.message,
    502,
    mapped.retryable
  );
}

export function mapApiErrorToUserMessage(
  code: BridgetClientErrorCode,
  _statusCode?: number
): { message: string; retryable: boolean } {
  switch (code) {
    case 'INVALID_REQUEST':
      return {
        message:
          'Your request could not be validated. Confirm that your submitted text and selections are complete, then try again.',
        retryable: false,
      };
    case 'UNSUPPORTED_TASK_TYPE':
      return {
        message:
          'The requested analysis task type is not supported by Bridget.',
        retryable: false,
      };
    case 'MISSING_API_KEY':
      return {
        message:
          'The server is missing or cannot authenticate its Google Gemini API key. Configure GEMINI_API_KEY on the backend before retrying.',
        retryable: true,
      };
    case 'RATE_LIMIT_OR_QUOTA':
      return {
        message:
          'The AI analysis service is temporarily unavailable due to rate limits or quota exhaustion. Your text has been preserved—please wait briefly and try again.',
        retryable: true,
      };
    case 'GEMINI_API_ERROR':
      return {
        message:
          'The AI analysis service is temporarily unavailable due to an upstream error. Your text has been preserved—please retry in a moment.',
        retryable: true,
      };
    case 'INVALID_AI_RESPONSE':
      return {
        message:
          'The AI service returned an invalid or incomplete response structure that could not be verified. Your text has been preserved—please try again.',
        retryable: true,
      };
    case 'NOT_FOUND':
      return {
        message:
          'The requested analysis endpoint could not be found on the server. Confirm the backend server is running and try again.',
        retryable: true,
      };
    case 'NETWORK_ERROR':
      return {
        message:
          'Could not connect to the Bridget analysis server. Check your connection or backend status—your text has been preserved.',
        retryable: true,
      };
    case 'INTERNAL_SERVER_ERROR':
    default:
      return {
        message:
          'An unexpected server error occurred while processing your request. Your text has been preserved—please try again later.',
        retryable: true,
      };
  }
}

async function postJson<TResponse>(
  url: string,
  payload: unknown,
  options?: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  }
): Promise<TResponse> {
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;

  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: options?.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    if (
      typeof error === 'object' &&
      error !== null &&
      'name' in error &&
      (error as { name?: unknown }).name === 'AbortError'
    ) {
      throw error;
    }
    const mapped = mapApiErrorToUserMessage('NETWORK_ERROR');
    throw new BridgetClientApiError(
      'NETWORK_ERROR',
      mapped.message,
      undefined,
      mapped.retryable
    );
  }

  let parsedBody: unknown = null;
  try {
    parsedBody = await response.json();
  } catch {
    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (contentType.includes('text/html')) {
      if (
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504
      ) {
        throw new BridgetClientApiError(
          'GEMINI_API_ERROR',
          'The backend gateway returned a temporary service error while waiting for analysis. Your text has been preserved—please retry in a moment.',
          response.status,
          true
        );
      }
      throw new BridgetClientApiError(
        'NETWORK_ERROR',
        'The backend endpoint returned an HTML page instead of JSON. Refresh your signed-in AI Studio tab if using preview, or make sure the Node server (server.ts) is running if deployed externally (static hosts like GitHub Pages cannot run /api routes).',
        response.status,
        true
      );
    }
    if (!response.ok) {
      const fallbackCode: BridgetClientErrorCode =
        response.status === 404 ? 'NOT_FOUND' : 'INTERNAL_SERVER_ERROR';
      const mapped = mapApiErrorToUserMessage(fallbackCode, response.status);
      throw new BridgetClientApiError(
        fallbackCode,
        mapped.message,
        response.status,
        mapped.retryable
      );
    }
    throwInvalidAiResponse();
  }

  if (!response.ok) {
    const errEnvelope = parsedBody as BackendErrorEnvelope | null;
    const rawCode = errEnvelope?.error?.code;
    const code: BridgetClientErrorCode =
      typeof rawCode === 'string' &&
      KNOWN_ERROR_CODES.has(rawCode as BridgetClientErrorCode)
        ? (rawCode as BridgetClientErrorCode)
        : response.status === 400
          ? 'INVALID_REQUEST'
          : response.status === 429
            ? 'RATE_LIMIT_OR_QUOTA'
            : response.status === 503
              ? 'MISSING_API_KEY'
              : response.status === 502
                ? 'GEMINI_API_ERROR'
                : response.status === 404
                  ? 'NOT_FOUND'
                  : 'INTERNAL_SERVER_ERROR';

    const mapped = mapApiErrorToUserMessage(code, response.status);
    let userMessage = mapped.message;

    if (code === 'RATE_LIMIT_OR_QUOTA' && Array.isArray(errEnvelope?.error?.details)) {
      const safeDetailEntries = errEnvelope.error.details.filter(
        (d): d is string => typeof d === 'string'
      );
      const hasZeroQuota = safeDetailEntries.some((d) =>
        /\bquotaValue=0\b/.test(d)
      );
      const hasFreeTierDailyLimit = safeDetailEntries.includes(
        'quotaScope=free_tier_daily_limit'
      );
      const retryMatch = safeDetailEntries
        .map((d) => d.match(/^retryDelay=([0-9]+(?:\.[0-9]+)?s)$/))
        .find((m) => Boolean(m));

      if (hasZeroQuota) {
        userMessage =
          'The active Google Gemini project or API key currently has zero allocated quota for this model/endpoint (limit: 0). Verify model access or billing in Google AI Studio. Your text has been preserved.';
      } else if (retryMatch?.[1]) {
        const secs = Math.ceil(Number(retryMatch[1].slice(0, -1)));
        if (Number.isFinite(secs) && secs >= 3600) {
          const hours = Math.floor(secs / 3600);
          const mins = Math.round((secs % 3600) / 60);
          const label = mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
          userMessage = hasFreeTierDailyLimit
            ? `The Free Tier daily request quota for this Gemini model has been reached (reset in about ${label}). Upgrade your tier or select a billing-enabled API key in Google AI Studio Settings > Secrets. Your text has been preserved.`
            : `The Gemini API daily quota appears exhausted (reset in about ${label}). Verify your quota or project key in Google AI Studio. Your text has been preserved.`;
        } else if (Number.isFinite(secs) && secs >= 90) {
          const mins = Math.round(secs / 60);
          userMessage = `The AI analysis service is temporarily rate-limited. Please wait about ${mins} minute${mins === 1 ? '' : 's'} before retrying. Your text has been preserved.`;
        } else {
          userMessage = `The AI analysis service is temporarily rate-limited. Please wait about ${retryMatch[1]} before retrying. Your text has been preserved.`;
        }
      } else if (hasFreeTierDailyLimit) {
        userMessage =
          'The Free Tier daily request quota for this Gemini model has been reached. Wait for the daily reset or select a billing-enabled API key in Google AI Studio Settings > Secrets. Your text has been preserved.';
      }
    } else if (
      code === 'GEMINI_API_ERROR' &&
      Array.isArray(errEnvelope?.error?.details)
    ) {
      const safeDetailEntries = errEnvelope.error.details.filter(
        (d): d is string => typeof d === 'string'
      );
      const isPrimaryQuotaFallback = safeDetailEntries.includes(
        'primaryQuotaFallback=true'
      );
      if (
        safeDetailEntries.includes('upstreamStatus=503') ||
        safeDetailEntries.includes('googleStatus=UNAVAILABLE')
      ) {
        userMessage = isPrimaryQuotaFallback
          ? 'The primary Gemini model reached its Free Tier quota and the fallback model is temporarily busy due to high demand. Wait briefly and retry, or select a billing-enabled API key in Google AI Studio Settings > Secrets. Your text has been preserved.'
          : 'The Gemini model is temporarily unavailable due to high demand. Your text has been preserved—please retry in a moment.';
      } else if (
        safeDetailEntries.includes('upstreamError=APIConnectionError') ||
        safeDetailEntries.includes('upstreamError=APIConnectionTimeoutError')
      ) {
        userMessage =
          'Could not reach the Gemini analysis service due to a temporary network connection error. Your text has been preserved—please retry in a moment.';
      }
    }

    throw new BridgetClientApiError(
      code,
      userMessage,
      response.status,
      mapped.retryable
    );
  }

  return parsedBody as TResponse;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Calls POST /api/anonymize and maps the validated backend payload into
 * frontend ResumeDetectionResponse types, validating span offsets and
 * ensuring every detection starts unapproved.
 */
export async function analyzeResumeWithApi(params: {
  text: string;
  selectedCategories: IdentifierCategory[];
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<ResumeDetectionResponse> {
  const raw = await postJson<BackendAnonymizationApiResponse>(
    '/api/anonymize',
    {
      taskType: 'RESUME_ANONYMIZATION',
      text: params.text,
      selectedCategories: params.selectedCategories,
    },
    {
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    }
  );

  if (
    !isObjectRecord(raw) ||
    raw.taskType !== 'RESUME_ANONYMIZATION' ||
    !VALID_PROCESSING_STATUSES.has(raw.processingStatus) ||
    !isObjectRecord(raw.anonymizationResult) ||
    !Array.isArray(raw.anonymizationResult.detectedIdentifiers) ||
    !isObjectRecord(raw.validationSummary)
  ) {
    throwInvalidAiResponse();
  }

  const selectedSet = new Set<IdentifierCategory>(params.selectedCategories);
  let clientFilteredInvalid = 0;
  let clientFilteredOverlapping = 0;

  // Validate exact positions against submitted text, prevent overlaps,
  // and enforce human-in-the-loop rule: no returned detection starts approved.
  const sortedValidCandidates = raw.anonymizationResult.detectedIdentifiers
    .filter((item) => {
      const valid =
        isObjectRecord(item) &&
        typeof item.id === 'string' &&
        typeof item.originalText === 'string' &&
        selectedSet.has(item.category) &&
        Number.isInteger(item.startIndex) &&
        Number.isInteger(item.endIndex) &&
        item.startIndex >= 0 &&
        item.endIndex > item.startIndex &&
        item.endIndex <= params.text.length &&
        params.text.slice(item.startIndex, item.endIndex) === item.originalText;
      if (!valid) {
        clientFilteredInvalid += 1;
      }
      return valid;
    })
    .sort((a, b) => a.startIndex - b.startIndex || a.endIndex - b.endIndex);

  const detectedIdentifiers: DetectedIdentifier[] = [];
  let lastEnd = 0;
  for (const item of sortedValidCandidates) {
    if (item.startIndex < lastEnd) {
      clientFilteredOverlapping += 1;
      continue;
    }
    lastEnd = item.endIndex;
    detectedIdentifiers.push({
      id: item.id,
      originalText: item.originalText,
      category: item.category,
      replacementPlaceholder: item.replacementPlaceholder,
      startIndex: item.startIndex,
      endIndex: item.endIndex,
      contextSnippet: item.contextSnippet,
      confidence: item.confidence,
      rationale: item.rationale,
      isAmbiguous: Boolean(item.isAmbiguous),
      approved: false,
    });
  }

  const generalFeedback =
    typeof raw.generalFeedback === 'string' ? raw.generalFeedback.trim() : '';

  const summaryMessage =
    generalFeedback ||
    (detectedIdentifiers.length > 0
      ? `Detected ${detectedIdentifiers.length} identifier${
          detectedIdentifiers.length === 1 ? '' : 's'
        } across your selected categories for manual review.`
      : 'No matching identifiers were detected for the selected categories.');

  return {
    taskType: 'RESUME_ANONYMIZATION',
    processingStatus: raw.processingStatus,
    generalFeedback,
    model: typeof raw.model === 'string' ? raw.model : '',
    detectedIdentifiers,
    preservedContentSummary:
      typeof raw.anonymizationResult.preservedContentSummary === 'string'
        ? raw.anonymizationResult.preservedContentSummary
        : '',
    summaryMessage,
    validationSummary: {
      ...raw.validationSummary,
      validatedDetections: detectedIdentifiers.length,
      excludedNotFound:
        (raw.validationSummary.excludedNotFound ?? 0) + clientFilteredInvalid,
      excludedOverlapping:
        (raw.validationSummary.excludedOverlapping ?? 0) +
        clientFilteredOverlapping,
    },
  };
}

/**
 * Calls POST /api/audit and maps the validated backend response into
 * frontend ScreeningAuditResult types without altering backend scores or spans.
 */
export async function auditScreeningCriteriaWithApi(params: {
  text: string;
  roleContext?: RoleContextInput;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<ScreeningAuditResult> {
  const trimmedJobTitle = params.roleContext?.jobTitle?.trim() ?? '';
  const trimmedResponsibilities =
    params.roleContext?.mainResponsibilities?.trim() ?? '';
  const hasRoleContext =
    trimmedJobTitle.length > 0 || trimmedResponsibilities.length > 0;

  const requestBody: {
    taskType: 'SCREENING_AUDIT';
    text: string;
    roleContext?: {
      jobTitle?: string;
      mainResponsibilities?: string;
    };
  } = {
    taskType: 'SCREENING_AUDIT',
    text: params.text,
  };

  if (hasRoleContext) {
    requestBody.roleContext = {
      ...(trimmedJobTitle ? { jobTitle: trimmedJobTitle } : {}),
      ...(trimmedResponsibilities
        ? { mainResponsibilities: trimmedResponsibilities }
        : {}),
    };
  }

  const raw = await postJson<BackendAuditApiResponse>(
    '/api/audit',
    requestBody,
    {
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    }
  );

  if (
    !isObjectRecord(raw) ||
    raw.taskType !== 'SCREENING_AUDIT' ||
    !VALID_PROCESSING_STATUSES.has(raw.processingStatus) ||
    !VALID_AUDIT_STATUSES.has(raw.auditStatus) ||
    !isObjectRecord(raw.screeningAuditResult) ||
    !Array.isArray(raw.screeningAuditResult.scoreBreakdown) ||
    !Array.isArray(raw.screeningAuditResult.findings) ||
    typeof raw.screeningAuditResult.originalCriteriaSnapshot !== 'string' ||
    typeof raw.screeningAuditResult.suggestedRevisedCriteria !== 'string' ||
    !isObjectRecord(raw.validationSummary)
  ) {
    throwInvalidAiResponse();
  }

  const resultObj = raw.screeningAuditResult;

  if (
    typeof resultObj.inclusivityScore !== 'number' ||
    !Number.isFinite(resultObj.inclusivityScore) ||
    resultObj.inclusivityScore < 0 ||
    resultObj.inclusivityScore > 100
  ) {
    throwInvalidAiResponse();
  }

  if (raw.processingStatus === 'COMPLETED') {
    if (resultObj.scoreBreakdown.length !== 4) {
      throwInvalidAiResponse();
    }
    for (const factor of resultObj.scoreBreakdown) {
      if (
        !isObjectRecord(factor) ||
        typeof factor.key !== 'string' ||
        typeof factor.label !== 'string' ||
        typeof factor.weightPercent !== 'number' ||
        !Number.isFinite(factor.weightPercent) ||
        typeof factor.subScore !== 'number' ||
        !Number.isFinite(factor.subScore) ||
        factor.subScore < 0 ||
        factor.subScore > 100
      ) {
        throwInvalidAiResponse();
      }
    }
  }

  const snapshot = resultObj.originalCriteriaSnapshot;
  let clientFilteredInvalid = 0;
  let clientFilteredOverlapping = 0;

  const sortedValidFindings = resultObj.findings
    .filter((f) => {
      const valid =
        isObjectRecord(f) &&
        typeof f.id === 'string' &&
        typeof f.flaggedText === 'string' &&
        Number.isInteger(f.startIndex) &&
        Number.isInteger(f.endIndex) &&
        f.startIndex >= 0 &&
        f.endIndex > f.startIndex &&
        f.endIndex <= snapshot.length &&
        snapshot.slice(f.startIndex, f.endIndex) === f.flaggedText;
      if (!valid) {
        clientFilteredInvalid += 1;
      }
      return valid;
    })
    .sort((a, b) => a.startIndex - b.startIndex || a.endIndex - b.endIndex);

  const findings: ScreeningFinding[] = [];
  let lastEnd = 0;
  for (const f of sortedValidFindings) {
    if (f.startIndex < lastEnd) {
      clientFilteredOverlapping += 1;
      continue;
    }
    lastEnd = f.endIndex;
    findings.push({ ...f });
  }

  const generalFeedback =
    typeof raw.generalFeedback === 'string' ? raw.generalFeedback.trim() : '';

  const fallbackSummary =
    raw.auditStatus === 'NO_FINDINGS'
      ? 'Audit completed with no flagged gender-bias or proxy-barrier findings. Continue reviewing criteria with human judgment before finalizing.'
      : `Audit identified ${findings.length} screening item${
          findings.length === 1 ? '' : 's'
        } for human review.`;

  return {
    taskType: 'SCREENING_AUDIT',
    processingStatus: raw.processingStatus,
    status: raw.auditStatus,
    summaryMessage: generalFeedback || fallbackSummary,
    model: typeof raw.model === 'string' ? raw.model : '',
    roleContextUsed: Boolean(raw.roleContextUsed),
    inclusivityScore: resultObj.inclusivityScore,
    scoreDisclaimer:
      typeof resultObj.scoreDisclaimer === 'string'
        ? resultObj.scoreDisclaimer
        : '',
    scoreBreakdown: resultObj.scoreBreakdown,
    findings,
    suggestedRevisedCriteria: resultObj.suggestedRevisedCriteria,
    originalCriteriaSnapshot: snapshot,
    validationSummary: {
      ...raw.validationSummary,
      validatedFindings: findings.length,
      excludedNotFound:
        (raw.validationSummary.excludedNotFound ?? 0) + clientFilteredInvalid,
      excludedOverlapping:
        (raw.validationSummary.excludedOverlapping ?? 0) +
        clientFilteredOverlapping,
    },
  };
}
