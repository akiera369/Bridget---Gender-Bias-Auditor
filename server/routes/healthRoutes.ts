import { Router } from 'express';
import { getGeminiConfigStatus } from '../config/env.ts';

export const healthRouter = Router();

/**
 * GET /api/health
 * Lightweight server health check reporting backend status and whether
 * GEMINI_API_KEY is configured without exposing secrets or calling Gemini.
 */
healthRouter.get('/health', (_req, res) => {
  const geminiStatus = getGeminiConfigStatus();

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    status: 'ok',
    service: 'bridget-backend',
    apiMode: 'interactions',
    model: geminiStatus.model,
    geminiConfigured: geminiStatus.configured,
    statelessStorage: true,
    timestamp: new Date().toISOString(),
  });
});
