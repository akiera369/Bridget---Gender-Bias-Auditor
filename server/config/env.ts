export interface ServerEnvConfig {
  port: number;
  nodeEnv: string;
  geminiApiKey: string | undefined;
  geminiModel: string;
  geminiFallbackModel: string | undefined;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';

export function getServerEnv(): ServerEnvConfig {
  const rawPort = process.env.PORT;
  const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : 3000;
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;

  const rawKey = process.env.GEMINI_API_KEY?.trim();
  const geminiApiKey = rawKey && rawKey.length > 0 ? rawKey : undefined;

  const rawModel = process.env.GEMINI_MODEL?.trim();
  const geminiModel =
    rawModel && rawModel.length > 0 ? rawModel : DEFAULT_GEMINI_MODEL;

  const rawFallback = process.env.GEMINI_FALLBACK_MODEL?.trim();
  let geminiFallbackModel: string | undefined;
  if (rawFallback === 'none' || rawFallback === 'off' || rawFallback === 'false') {
    geminiFallbackModel = undefined;
  } else if (rawFallback && rawFallback.length > 0) {
    geminiFallbackModel = rawFallback;
  } else {
    geminiFallbackModel =
      geminiModel === DEFAULT_FALLBACK_GEMINI_MODEL
        ? undefined
        : DEFAULT_FALLBACK_GEMINI_MODEL;
  }

  return {
    port,
    nodeEnv: process.env.NODE_ENV ?? 'development',
    geminiApiKey,
    geminiModel,
    geminiFallbackModel,
  };
}

export function getGeminiConfigStatus(): {
  configured: boolean;
  model: string;
} {
  const env = getServerEnv();
  return {
    configured: Boolean(env.geminiApiKey),
    model: env.geminiModel,
  };
}
