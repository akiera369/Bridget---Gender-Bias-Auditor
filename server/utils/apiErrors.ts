export type ApiErrorCode =
  | 'MISSING_API_KEY'
  | 'INVALID_REQUEST'
  | 'UNSUPPORTED_TASK_TYPE'
  | 'GEMINI_API_ERROR'
  | 'RATE_LIMIT_OR_QUOTA'
  | 'INVALID_AI_RESPONSE'
  | 'NOT_FOUND'
  | 'INTERNAL_SERVER_ERROR';

export interface SafeApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    details?: string[];
  };
}

export class BridgetApiError extends Error {
  public readonly code: ApiErrorCode;
  public readonly statusCode: number;
  public readonly details?: string[];

  constructor(
    code: ApiErrorCode,
    statusCode: number,
    message: string,
    details?: string[]
  ) {
    super(message);
    this.name = 'BridgetApiError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }

  toResponseBody(): SafeApiErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details && this.details.length > 0
          ? { details: this.details }
          : {}),
      },
    };
  }
}

export function createMissingApiKeyError(): BridgetApiError {
  return new BridgetApiError(
    'MISSING_API_KEY',
    500,
    'Google Gemini API configuration is missing on the server. Configure GEMINI_API_KEY in the Google AI Studio Settings > Secrets panel or your backend environment variables, then restart the server.'
  );
}

export interface SafeGeminiQuotaFailure {
  quotaMetric?: string;
  quotaId?: string;
  quotaValue?: string;
  model?: string;
  location?: string;
}

export interface SafeGeminiDiagnostics {
  upstreamStatus?: number;
  googleStatus?: string;
  upstreamMessage?: string;
  retryDelay?: string;
  quotaFailures: SafeGeminiQuotaFailure[];
}

/**
 * Redacts potential API keys or credential tokens before writing diagnostic logs.
 */
export function sanitizeErrorForLog(error: unknown): string {
  const rawMessage =
    error instanceof Error ? error.message : String(error ?? 'Unknown error');
  return rawMessage
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(/(api[_-]?key\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/(x-goog-api-key\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]');
}

function sanitizeDiagnosticText(value: unknown, maxLen = 200): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = sanitizeErrorForLog(new Error(value))
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}...` : cleaned;
}

function readHeaderValue(headers: unknown, headerName: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  if (
    'get' in headers &&
    typeof (headers as { get?: unknown }).get === 'function'
  ) {
    const val = (headers as { get: (name: string) => string | null }).get(
      headerName
    );
    return typeof val === 'string' && val.trim() ? val.trim() : undefined;
  }
  const record = headers as Record<string, unknown>;
  for (const [k, v] of Object.entries(record)) {
    if (k.toLowerCase() === headerName.toLowerCase() && typeof v === 'string') {
      const trimmed = v.trim();
      if (trimmed) return trimmed;
    }
  }
  return undefined;
}

function tryParseJsonObject(raw: unknown): Record<string, unknown> | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return undefined;
  try {
    const parsed = JSON.parse(trimmed);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Extracts safe, non-secret Google API diagnostic metadata (QuotaFailure,
 * RetryInfo, retry-after header, upstream status) from @google/genai errors.
 */
export function extractSafeGeminiDiagnostics(
  error: unknown
): SafeGeminiDiagnostics {
  const diagnostics: SafeGeminiDiagnostics = {
    quotaFailures: [],
  };

  if (typeof error !== 'object' || error === null) {
    diagnostics.upstreamMessage = sanitizeDiagnosticText(String(error ?? ''), 400);
    return diagnostics;
  }

  const visited = new Set<unknown>();
  const payloads: Array<Record<string, unknown>> = [];
  let current: unknown = error;
  let depth = 0;

  while (
    typeof current === 'object' &&
    current !== null &&
    !visited.has(current) &&
    depth < 4
  ) {
    visited.add(current);
    const rec = current as Record<string, unknown>;

    if (diagnostics.upstreamStatus === undefined) {
      if (typeof rec.status === 'number') {
        diagnostics.upstreamStatus = rec.status;
      } else if (typeof rec.statusCode === 'number') {
        diagnostics.upstreamStatus = rec.statusCode;
      }
    }

    if (diagnostics.retryDelay === undefined && rec.headers) {
      const retryAfter = readHeaderValue(rec.headers, 'retry-after');
      if (retryAfter) {
        diagnostics.retryDelay = /^\d+$/.test(retryAfter)
          ? `${retryAfter}s`
          : sanitizeDiagnosticText(retryAfter, 40);
      }
    }

    if (diagnostics.upstreamMessage === undefined && typeof rec.message === 'string') {
      diagnostics.upstreamMessage = sanitizeDiagnosticText(rec.message, 400);
    }

    const candidates = [rec.error, rec.data$, tryParseJsonObject(rec.body)];
    for (const cand of candidates) {
      if (typeof cand === 'object' && cand !== null && !Array.isArray(cand)) {
        const candRec = cand as Record<string, unknown>;
        payloads.push(candRec);
        if (
          typeof candRec.error === 'object' &&
          candRec.error !== null &&
          !Array.isArray(candRec.error)
        ) {
          payloads.push(candRec.error as Record<string, unknown>);
        }
      }
    }

    current = rec.cause;
    depth += 1;
  }

  for (const payload of payloads) {
    if (
      diagnostics.googleStatus === undefined &&
      typeof payload.status === 'string'
    ) {
      diagnostics.googleStatus = sanitizeDiagnosticText(payload.status, 64);
    }
    if (typeof payload.message === 'string') {
      const msg = sanitizeDiagnosticText(payload.message, 400);
      if (msg) {
        diagnostics.upstreamMessage = msg;
      }
    }

    const details = Array.isArray(payload.details) ? payload.details : [];
    for (const detail of details) {
      if (typeof detail !== 'object' || detail === null) continue;
      const d = detail as Record<string, unknown>;

      if (typeof d.retryDelay === 'string' && !diagnostics.retryDelay) {
        diagnostics.retryDelay = sanitizeDiagnosticText(d.retryDelay, 40);
      }

      if (Array.isArray(d.violations)) {
        for (const v of d.violations) {
          if (typeof v !== 'object' || v === null) continue;
          const vr = v as Record<string, unknown>;
          const dims =
            typeof vr.quotaDimensions === 'object' && vr.quotaDimensions !== null
              ? (vr.quotaDimensions as Record<string, unknown>)
              : {};
          diagnostics.quotaFailures.push({
            quotaMetric: sanitizeDiagnosticText(vr.quotaMetric, 140),
            quotaId: sanitizeDiagnosticText(vr.quotaId, 120),
            quotaValue: sanitizeDiagnosticText(vr.quotaValue, 40),
            model: sanitizeDiagnosticText(dims.model, 80),
            location: sanitizeDiagnosticText(dims.location, 60),
          });
        }
      }
    }
  }

  return diagnostics;
}

function isFreeTierDailyLimitMessage(message?: string): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('free tier') &&
    (lower.includes('requests per day') || lower.includes('per day'))
  );
}

function buildSafeRateLimitDetails(diag: SafeGeminiDiagnostics): string[] {
  const details: string[] = [];
  if (diag.googleStatus) {
    details.push(`googleStatus=${diag.googleStatus}`);
  }
  if (isFreeTierDailyLimitMessage(diag.upstreamMessage)) {
    details.push('quotaScope=free_tier_daily_limit');
  }
  if (diag.retryDelay) {
    details.push(`retryDelay=${diag.retryDelay}`);
  }
  for (const q of diag.quotaFailures.slice(0, 3)) {
    const parts: string[] = [];
    if (q.quotaId) parts.push(`quotaId=${q.quotaId}`);
    if (q.quotaMetric) parts.push(`quotaMetric=${q.quotaMetric}`);
    if (q.quotaValue !== undefined) parts.push(`quotaValue=${q.quotaValue}`);
    if (q.model) parts.push(`model=${q.model}`);
    if (parts.length > 0) {
      details.push(parts.join(', '));
    }
  }
  return details;
}

function formatRetryDelayForMessage(retryDelay: string): string {
  const match = retryDelay.match(/^(\d+(?:\.\d+)?)s$/);
  if (!match) return retryDelay;
  const totalSeconds = Math.ceil(Number(match[1]));
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return retryDelay;
  if (totalSeconds < 90) return `about ${totalSeconds}s`;
  if (totalSeconds < 3600) {
    const mins = Math.round(totalSeconds / 60);
    return `about ${mins} minute${mins === 1 ? '' : 's'} (${totalSeconds}s)`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const remMins = Math.round((totalSeconds % 3600) / 60);
  const durationLabel =
    remMins > 0
      ? `${hours}h ${remMins}m`
      : `${hours} hour${hours === 1 ? '' : 's'}`;
  return `about ${durationLabel} (daily quota reset; ${totalSeconds}s)`;
}

/**
 * Maps upstream Gemini SDK failures into safe, user-facing API errors
 * without exposing API keys, raw headers, stack traces, or submitted document text.
 */
export function mapGeminiSdkError(error: unknown): BridgetApiError {
  if (error instanceof BridgetApiError) {
    return error;
  }

  const diag = extractSafeGeminiDiagnostics(error);
  const sanitizedMsg = [
    sanitizeErrorForLog(error),
    diag.googleStatus ?? '',
    diag.upstreamMessage ?? '',
  ]
    .join(' ')
    .toLowerCase();
  const statusCandidate = diag.upstreamStatus;

  if (
    statusCandidate === 429 ||
    sanitizedMsg.includes('resource_exhausted') ||
    sanitizedMsg.includes('rate limit') ||
    sanitizedMsg.includes('quota')
  ) {
    const hasZeroQuota = diag.quotaFailures.some((q) => q.quotaValue === '0');
    const isFreeTierDaily = isFreeTierDailyLimitMessage(diag.upstreamMessage);
    const safeDetails = buildSafeRateLimitDetails(diag);
    const message = hasZeroQuota
      ? 'The active Google Gemini project or API key has zero allocated quota for this model/endpoint (limit: 0). Verify model access or billing in Google AI Studio.'
      : isFreeTierDaily
        ? `The Free Tier daily request limit for this Gemini model has been reached${
            diag.retryDelay
              ? ` (retry in ${formatRetryDelayForMessage(diag.retryDelay)})`
              : ''
          }. Wait for the daily reset or select a billing-enabled API key in Google AI Studio Settings > Secrets.`
        : diag.retryDelay
          ? `The Gemini API rate limit or quota was exceeded. Please wait ${formatRetryDelayForMessage(diag.retryDelay)} before retrying, or verify your quota in Google AI Studio.`
          : 'The Gemini API rate limit or quota was exceeded. Please wait briefly and try again, or verify your quota in Google AI Studio.';

    return new BridgetApiError(
      'RATE_LIMIT_OR_QUOTA',
      429,
      message,
      safeDetails.length > 0 ? safeDetails : undefined
    );
  }

  if (
    statusCandidate === 401 ||
    statusCandidate === 403 ||
    sanitizedMsg.includes('api_key_invalid') ||
    sanitizedMsg.includes('permission_denied') ||
    sanitizedMsg.includes('unauthorized')
  ) {
    return new BridgetApiError(
      'MISSING_API_KEY',
      500,
      'The server could not authenticate with the Gemini API. Verify that GEMINI_API_KEY is valid in your backend environment or Google AI Studio Settings > Secrets.'
    );
  }

  const upstreamDetails: string[] = [];
  if (diag.upstreamStatus !== undefined) {
    upstreamDetails.push(`upstreamStatus=${diag.upstreamStatus}`);
  }
  if (diag.googleStatus) {
    upstreamDetails.push(`googleStatus=${diag.googleStatus}`);
  }
  if (diag.upstreamMessage) {
    upstreamDetails.push(`upstreamMessage=${diag.upstreamMessage}`);
  }

  const isHighDemand503 =
    diag.upstreamStatus === 503 ||
    diag.googleStatus === 'UNAVAILABLE' ||
    sanitizedMsg.includes('high demand');

  const errName =
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    typeof (error as { name?: unknown }).name === 'string'
      ? (error as { name: string }).name
      : '';

  const isConnectionFailure =
    errName === 'APIConnectionError' ||
    errName === 'APIConnectionTimeoutError' ||
    sanitizedMsg.includes('fetch failed') ||
    sanitizedMsg.includes('unable to make request') ||
    sanitizedMsg.includes('econnreset') ||
    sanitizedMsg.includes('etimedout');

  if (isConnectionFailure && upstreamDetails.length === 0 && errName) {
    upstreamDetails.push(`upstreamError=${errName}`);
  }

  return new BridgetApiError(
    'GEMINI_API_ERROR',
    500,
    isHighDemand503
      ? 'The Gemini model is temporarily unavailable due to high demand. Please retry in a moment.'
      : isConnectionFailure
        ? 'Could not reach the Gemini analysis service due to a temporary network connection error. Please retry in a moment.'
        : 'The Gemini analysis service encountered an upstream error while processing the request. Please try again shortly.',
    upstreamDetails.length > 0 ? upstreamDetails : undefined
  );
}
