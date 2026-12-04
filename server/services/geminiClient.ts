import { GoogleGenAI } from '@google/genai';
import {
  BRIDGET_ANONYMIZATION_RESPONSE_FORMAT,
  BRIDGET_AUDIT_RESPONSE_FORMAT,
  BRIDGET_SYSTEM_INSTRUCTION,
} from '../config/bridgetSchema.ts';
import { getServerEnv } from '../config/env.ts';
import {
  BridgetApiError,
  createMissingApiKeyError,
  extractSafeGeminiDiagnostics,
  mapGeminiSdkError,
  sanitizeErrorForLog,
} from '../utils/apiErrors.ts';
import {
  type BridgetAnalysisRequest,
  buildUntrustedInputEnvelope,
} from '../validation/requestValidation.ts';

/**
 * Creates a server-side @google/genai client instance using GEMINI_API_KEY
 * from the server environment. Throws a safe configuration error if unset.
 */
export function createGeminiClient(): GoogleGenAI {
  const { geminiApiKey } = getServerEnv();
  if (!geminiApiKey) {
    throw createMissingApiKeyError();
  }

  return new GoogleGenAI({
    apiKey: geminiApiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface InteractionStepLike {
  type?: string;
  content?: Array<{
    type?: string;
    text?: string;
  }>;
}

interface InteractionResponseLike {
  output_text?: string | null;
  steps?: InteractionStepLike[];
}

function tryParseJsonCandidate(candidate: string): unknown | undefined {
  try {
    return JSON.parse(candidate);
  } catch {
    return undefined;
  }
}

/**
 * Safely extracts and parses structured JSON text from a Gemini Interactions API
 * response without making assumptions about step ordering.
 */
export function extractStructuredJsonFromInteraction(
  interaction: InteractionResponseLike
): unknown {
  const candidates: string[] = [];

  if (Array.isArray(interaction.steps) && interaction.steps.length > 0) {
    const trailingParts: string[] = [];
    let foundTrailingModelOutput = false;
    for (let i = interaction.steps.length - 1; i >= 0; i--) {
      const step = interaction.steps[i];
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        foundTrailingModelOutput = true;
        const textParts = step.content
          .filter(
            (part) => part?.type === 'text' && typeof part.text === 'string'
          )
          .map((part) => part.text as string);
        const stepText = textParts.join('');
        if (stepText) {
          trailingParts.unshift(stepText);
        }
      } else if (foundTrailingModelOutput) {
        break;
      }
    }
    const combinedTrailing = trailingParts.join('').trim();
    if (combinedTrailing) {
      candidates.push(combinedTrailing);
    }
  }

  if (typeof interaction.output_text === 'string') {
    const trimmedOutputText = interaction.output_text.trim();
    if (trimmedOutputText && !candidates.includes(trimmedOutputText)) {
      candidates.push(trimmedOutputText);
    }
  }

  const rawText = candidates[0] ?? '';

  if (!rawText) {
    const stepTypes = Array.isArray(interaction.steps)
      ? interaction.steps.map((s) => s?.type ?? 'unknown').join(',')
      : 'none';
    throw new BridgetApiError(
      'INVALID_AI_RESPONSE',
      500,
      'The Gemini service returned an empty response.',
      [`stage=empty_output`, `steps=${stepTypes || 'empty'}`]
    );
  }

  for (const candidateText of candidates) {
    // 1. Direct JSON parse
    const direct = tryParseJsonCandidate(candidateText);
    if (direct !== undefined) {
      return direct;
    }

    // 2. Markdown code-fence stripped JSON parse
    const fenceMatch = candidateText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenceMatch?.[1]) {
      const fenced = tryParseJsonCandidate(fenceMatch[1].trim());
      if (fenced !== undefined) {
        return fenced;
      }
    }

    // 3. Outermost JSON object slice if brief prose surrounded the JSON object
    const firstBrace = candidateText.indexOf('{');
    const lastBrace = candidateText.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const sliced = tryParseJsonCandidate(
        candidateText.slice(firstBrace, lastBrace + 1)
      );
      if (sliced !== undefined) {
        return sliced;
      }
    }
  }

  const firstBrace = rawText.indexOf('{');
  const lastBrace = rawText.lastIndexOf('}');
  throw new BridgetApiError(
    'INVALID_AI_RESPONSE',
    500,
    'The Gemini service returned malformed JSON that could not be parsed.',
    [
      'stage=json_parse',
      `length=${rawText.length}`,
      `startsWithFence=${rawText.startsWith('```')}`,
      `hasBraces=${firstBrace !== -1 && lastBrace > firstBrace}`,
    ]
  );
}

function getErrorChainTextAndCodes(error: unknown): {
  names: string[];
  codes: string[];
  text: string;
} {
  const names: string[] = [];
  const codes: string[] = [];
  const messages: string[] = [];
  const visited = new Set<unknown>();
  let current: unknown = error;
  let depth = 0;

  while (
    typeof current === 'object' &&
    current !== null &&
    !visited.has(current) &&
    depth < 5
  ) {
    visited.add(current);
    const rec = current as Record<string, unknown>;
    if (typeof rec.name === 'string' && rec.name) {
      names.push(rec.name);
    }
    if (typeof rec.code === 'string' && rec.code) {
      codes.push(rec.code);
    }
    if (typeof rec.message === 'string' && rec.message) {
      messages.push(sanitizeErrorForLog(new Error(rec.message)));
    }
    current = rec.cause;
    depth += 1;
  }

  return {
    names,
    codes,
    text: messages.join(' '),
  };
}

function isTransientDemandOrServerError(error: unknown): boolean {
  const diag = extractSafeGeminiDiagnostics(error);
  const status = diag.upstreamStatus;
  if (
    status === 408 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  ) {
    return true;
  }
  const chain = getErrorChainTextAndCodes(error);
  if (
    chain.names.some(
      (n) =>
        n === 'APIConnectionError' ||
        n === 'APIConnectionTimeoutError' ||
        n === 'FetchError'
    )
  ) {
    return true;
  }
  if (
    chain.codes.some((c) =>
      /^(ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|UND_ERR_)/i.test(
        c
      )
    )
  ) {
    return true;
  }
  const msg = `${sanitizeErrorForLog(error)} ${chain.text} ${diag.googleStatus ?? ''} ${diag.upstreamMessage ?? ''}`.toLowerCase();
  return (
    msg.includes('high demand') ||
    diag.googleStatus === 'UNAVAILABLE' ||
    msg.includes('temporarily unavailable') ||
    msg.includes('fetch failed') ||
    msg.includes('unable to make request') ||
    msg.includes('socket hang up') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('eai_again') ||
    msg.includes('timed out')
  );
}

function shouldRetryWithFallbackModel(error: unknown): boolean {
  const diag = extractSafeGeminiDiagnostics(error);
  if (diag.upstreamStatus === 429) {
    return true;
  }
  const msg = `${sanitizeErrorForLog(error)} ${diag.googleStatus ?? ''} ${diag.upstreamMessage ?? ''}`.toLowerCase();
  if (msg.includes('resource_exhausted') || msg.includes('rate limit')) {
    return true;
  }
  return isTransientDemandOrServerError(error);
}

const primaryModelCooldownUntil = new Map<
  string,
  { until: number; had429: boolean }
>();

function getCooldownMsFromError(error: unknown): number {
  const diag = extractSafeGeminiDiagnostics(error);
  if (diag.retryDelay) {
    const match = diag.retryDelay.match(/^(\d+(?:\.\d+)?)s$/);
    if (match) {
      const parsedMs = Math.ceil(Number(match[1]) * 1000);
      if (Number.isFinite(parsedMs) && parsedMs > 0) {
        return Math.min(parsedMs, 5 * 60 * 1000);
      }
    }
  }
  return 60 * 1000;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const FALLBACK_MAX_TRANSIENT_RETRIES = 4;
const FALLBACK_RETRY_DELAYS_MS = [900, 1800, 3200, 5000] as const;

async function invokeModelWithFallbackRetries(
  ai: GeminiInteractionClientLike,
  model: string,
  request: BridgetAnalysisRequest,
  input: string,
  responseFormat: unknown,
  sdkRequestOptions: Record<string, unknown>,
  maxTransientRetries: number,
  useRealDelay: boolean
): Promise<unknown> {
  let attempt = 0;
  while (true) {
    try {
      return await ai.interactions.create(
        buildInteractionParamsForModel(model, request, input, responseFormat),
        sdkRequestOptions
      );
    } catch (error) {
      if (
        attempt < maxTransientRetries &&
        !(error instanceof BridgetApiError) &&
        isTransientDemandOrServerError(error)
      ) {
        const baseDelay =
          FALLBACK_RETRY_DELAYS_MS[
            Math.min(attempt, FALLBACK_RETRY_DELAYS_MS.length - 1)
          ];
        attempt += 1;
        if (useRealDelay && baseDelay > 0) {
          const jitter = Math.floor(Math.random() * 250);
          await sleep(baseDelay + jitter);
        }
        continue;
      }
      throw error;
    }
  }
}

function buildInteractionParamsForModel(
  model: string,
  request: BridgetAnalysisRequest,
  input: string,
  responseFormat: unknown
) {
  const thinkingLevel =
    request.taskType === 'RESUME_ANONYMIZATION' ? 'low' : 'medium';
  const supportsGemini4ThinkingLevel =
    model.startsWith('gemini-4-');

  return {
    model,
    input,
    system_instruction: BRIDGET_SYSTEM_INSTRUCTION,
    response_format: responseFormat as never,
    store: false,
    ...(supportsGemini4ThinkingLevel
      ? {
          generation_config: {
            thinking_level: thinkingLevel as 'low' | 'medium',
          },
        }
      : {}),
  };
}

function logUpstreamGeminiFailure(error: unknown, model: string): void {
  if (error instanceof BridgetApiError) return;
  const errObj =
    typeof error === 'object' && error !== null
      ? (error as Record<string, unknown>)
      : {};
  const diagnostics = extractSafeGeminiDiagnostics(error);
  const chain = getErrorChainTextAndCodes(error);
  const logPayload = JSON.stringify({
    model,
    name: typeof errObj.name === 'string' ? errObj.name : typeof error,
    status: diagnostics.upstreamStatus,
    googleStatus: diagnostics.googleStatus,
    retryDelay: diagnostics.retryDelay,
    quotaFailures: diagnostics.quotaFailures,
    causeCodes: chain.codes.length > 0 ? chain.codes : undefined,
    message:
      diagnostics.upstreamMessage ?? sanitizeErrorForLog(error).slice(0, 400),
  });
  if (diagnostics.upstreamStatus === 429) {
    console.info('[Bridget Gemini Rate Limit]:', logPayload);
  } else {
    console.error('[Bridget Gemini Upstream Error]:', logPayload);
  }
}

function mapFallbackErrorWithPrimaryContext(
  fallbackError: unknown,
  primaryWasRateLimited: boolean
): BridgetApiError {
  const mapped = mapGeminiSdkError(fallbackError);
  if (
    primaryWasRateLimited &&
    mapped.code === 'GEMINI_API_ERROR' &&
    (!mapped.details || !mapped.details.includes('primaryQuotaFallback=true'))
  ) {
    return new BridgetApiError(
      mapped.code,
      mapped.statusCode,
      mapped.message,
      [...(mapped.details ?? []), 'primaryQuotaFallback=true']
    );
  }
  return mapped;
}

export interface GeminiInteractionExecutionResult {
  payload: unknown;
  model: string;
}

/**
 * Executes a stateless Gemini Interactions API call configured for Bridget's
 * model (`gemini-4-hydrogen` by default), System Instruction, and JSON Schema.
 * Falls back once to `geminiFallbackModel` (`gemini-3.1-flash-lite`) if the
 * primary model returns 429 quota/rate-limit or 503 high-demand errors.
 * Sets `store: false` so submitted documents are not stored as persisted turns.
 */
export interface GeminiInteractionClientLike {
  interactions: {
    create: (
      params: Record<string, unknown>,
      options?: Record<string, unknown>
    ) => Promise<unknown>;
  };
}

export async function invokeBridgetGeminiInteractionWithMeta(
  request: BridgetAnalysisRequest,
  clientOverride?: GeminiInteractionClientLike
): Promise<GeminiInteractionExecutionResult> {
  const ai = clientOverride ?? (createGeminiClient() as unknown as GeminiInteractionClientLike);
  const { geminiModel, geminiFallbackModel, geminiApiKey } = getServerEnv();
  const input = buildUntrustedInputEnvelope(request);
  const responseFormat =
    request.taskType === 'RESUME_ANONYMIZATION'
      ? BRIDGET_ANONYMIZATION_RESPONSE_FORMAT
      : BRIDGET_AUDIT_RESPONSE_FORMAT;

  // Disable opaque SDK retry delays here so our explicit bounded retry loop
  // controls latency and fallback deterministically without multiplying waits.
  const sdkRequestOptions = {
    retries: {
      strategy: 'attempt-count-backoff' as const,
      maxRetries: 0,
      retryConnectionErrors: false,
    },
  };

  const canUseFallback =
    Boolean(geminiFallbackModel) && geminiFallbackModel !== geminiModel;
  const cooldownKey = `${geminiModel}:${geminiApiKey ? geminiApiKey.slice(-6) : 'nokey'}`;
  const cooldownEntry = !clientOverride
    ? primaryModelCooldownUntil.get(cooldownKey)
    : undefined;
  const isPrimaryInCooldown =
    Boolean(cooldownEntry) &&
    canUseFallback &&
    (cooldownEntry?.until ?? 0) > Date.now();
  const useRealDelay = !clientOverride;

  if (isPrimaryInCooldown && geminiFallbackModel) {
    try {
      const fallbackInteraction = await invokeModelWithFallbackRetries(
        ai,
        geminiFallbackModel,
        request,
        input,
        responseFormat,
        sdkRequestOptions,
        FALLBACK_MAX_TRANSIENT_RETRIES,
        useRealDelay
      );
      return {
        payload: extractStructuredJsonFromInteraction(
          fallbackInteraction as InteractionResponseLike
        ),
        model: geminiFallbackModel,
      };
    } catch (fallbackError) {
      logUpstreamGeminiFailure(fallbackError, geminiFallbackModel);
      throw mapFallbackErrorWithPrimaryContext(
        fallbackError,
        Boolean(cooldownEntry?.had429)
      );
    }
  }

  try {
    const interaction = await invokeModelWithFallbackRetries(
      ai,
      geminiModel,
      request,
      input,
      responseFormat,
      sdkRequestOptions,
      1,
      useRealDelay
    );

    return {
      payload: extractStructuredJsonFromInteraction(
        interaction as InteractionResponseLike
      ),
      model: geminiModel,
    };
  } catch (primaryError) {
    if (
      canUseFallback &&
      geminiFallbackModel &&
      !(primaryError instanceof BridgetApiError) &&
      shouldRetryWithFallbackModel(primaryError)
    ) {
      const primaryDiag = extractSafeGeminiDiagnostics(primaryError);
      const primaryWasRateLimited =
        primaryDiag.upstreamStatus === 429 ||
        `${primaryDiag.googleStatus ?? ''} ${primaryDiag.upstreamMessage ?? ''}`
          .toLowerCase()
          .includes('rate limit');

      if (!clientOverride && primaryWasRateLimited) {
        primaryModelCooldownUntil.set(cooldownKey, {
          until: Date.now() + getCooldownMsFromError(primaryError),
          had429: true,
        });
      }

      console.info(
        '[Bridget Gemini Fallback]:',
        JSON.stringify({
          fromModel: geminiModel,
          toModel: geminiFallbackModel,
          reasonStatus: primaryDiag.upstreamStatus ?? primaryDiag.googleStatus ?? 'rate_or_demand',
        })
      );

      try {
        const fallbackInteraction = await invokeModelWithFallbackRetries(
          ai,
          geminiFallbackModel,
          request,
          input,
          responseFormat,
          sdkRequestOptions,
          FALLBACK_MAX_TRANSIENT_RETRIES,
          useRealDelay
        );

        return {
          payload: extractStructuredJsonFromInteraction(
            fallbackInteraction as InteractionResponseLike
          ),
          model: geminiFallbackModel,
        };
      } catch (fallbackError) {
        logUpstreamGeminiFailure(fallbackError, geminiFallbackModel);
        const fallbackDiag = extractSafeGeminiDiagnostics(fallbackError);
        if (
          fallbackDiag.upstreamStatus === 400 ||
          fallbackDiag.upstreamStatus === 404
        ) {
          throw mapGeminiSdkError(primaryError);
        }
        throw mapFallbackErrorWithPrimaryContext(
          fallbackError,
          primaryWasRateLimited
        );
      }
    }

    logUpstreamGeminiFailure(primaryError, geminiModel);
    throw mapGeminiSdkError(primaryError);
  }
}

export async function invokeBridgetGeminiInteraction(
  request: BridgetAnalysisRequest
): Promise<unknown> {
  const result = await invokeBridgetGeminiInteractionWithMeta(request);
  return result.payload;
}
