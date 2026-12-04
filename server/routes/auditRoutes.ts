import { Router } from 'express';
import { auditScreeningCriteriaWithGemini } from '../services/screeningAuditService.ts';
import { validateScreeningAuditRequest } from '../validation/requestValidation.ts';

export const auditRouter = Router();

/**
 * POST /api/audit
 * Statelessly analyzes inbound ATS screening criteria and optional Role Context
 * using the server-side Gemini Interactions API client, returning validated
 * findings, deterministically computed rubric scores, and suggested alternatives
 * without modifying or storing submitted materials.
 */
auditRouter.post('/audit', async (req, res, next) => {
  try {
    const validatedRequest = validateScreeningAuditRequest(req.body);
    const result = await auditScreeningCriteriaWithGemini(validatedRequest);

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});
