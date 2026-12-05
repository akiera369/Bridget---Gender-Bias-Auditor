import { Router } from 'express';
import { anonymizeResumeWithGemini } from '../services/resumeAnonymizationService.js';
import { validateResumeAnonymizationRequest } from '../validation/requestValidation.js';

export const anonymizationRouter = Router();

/**
 * POST /api/anonymize
 * Statelessly detects selected personal identifiers in a candidate's plain-text
 * resume using the server-side Gemini Interactions API client, returning exact
 * validated positions for human review without modifying or persisting the resume.
 */
anonymizationRouter.post('/anonymize', async (req, res, next) => {
  try {
    const validatedRequest = validateResumeAnonymizationRequest(req.body);
    const result = await anonymizeResumeWithGemini(validatedRequest);

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});
