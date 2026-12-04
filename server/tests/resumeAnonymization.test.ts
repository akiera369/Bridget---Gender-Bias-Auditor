import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createServerApp } from '../../server.ts';
import {
  anonymizeResumeWithGemini,
  buildValidatedAnonymizationResponse,
  resolveAndValidateDetections,
} from '../services/resumeAnonymizationService.ts';
import {
  extractStructuredJsonFromInteraction,
} from '../services/geminiClient.ts';
import { BridgetApiError, mapGeminiSdkError } from '../utils/apiErrors.ts';
import { validateResumeAnonymizationRequest } from '../validation/requestValidation.ts';
import { applyApprovedRedactions } from '../../src/utils/resumeRedaction.ts';
import type { DetectedIdentifier } from '../../src/types/anonymization.ts';

async function withTestServer(
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const app = await createServerApp();
  const server = http.createServer(app);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    if (previousNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = previousNodeEnv;
    }
  }
}

test('validates all four supported categories and preserves compatibility with frontend redaction utility', async () => {
  const fictionalResume = [
    'Dr. Jordan Avery',
    'jordan.avery@example-mail.test | (555) 019-2834',
    'She led QA reporting for freight scheduling systems.',
  ].join('\n');

  const request = validateResumeAnonymizationRequest({
    taskType: 'RESUME_ANONYMIZATION',
    text: fictionalResume,
    selectedCategories: ['NAME', 'HONORIFIC', 'GENDERED_PRONOUN', 'CONTACT_INFO'],
  });

  const mockGeminiPayload = {
    taskType: 'RESUME_ANONYMIZATION',
    processingStatus: 'COMPLETED',
    generalFeedback: 'Detected personal identifiers across the selected categories.',
    anonymizationResult: {
      detectedIdentifiers: [
        {
          id: 'm1',
          originalText: 'Dr.',
          category: 'HONORIFIC',
          replacementPlaceholder: '[HONORIFIC]',
          contextSnippet: 'Dr. Jordan Avery',
          confidence: 'HIGH',
          rationale: 'Honorific title before candidate name.',
        },
        {
          id: 'm2',
          originalText: 'Jordan Avery',
          category: 'NAME',
          replacementPlaceholder: '[CANDIDATE_NAME]',
          contextSnippet: 'Dr. Jordan Avery',
          confidence: 'HIGH',
          rationale: 'Candidate name in resume header.',
        },
        {
          id: 'm3',
          originalText: 'jordan.avery@example-mail.test',
          category: 'CONTACT_INFO',
          replacementPlaceholder: '[CONTACT_INFO]',
          contextSnippet: 'jordan.avery@example-mail.test | (555)',
          confidence: 'HIGH',
          rationale: 'Personal email address.',
        },
        {
          id: 'm4',
          originalText: '(555) 019-2834',
          category: 'CONTACT_INFO',
          replacementPlaceholder: '[CONTACT_INFO]',
          contextSnippet: 'example-mail.test | (555) 019-2834',
          confidence: 'HIGH',
          rationale: 'Personal telephone number.',
        },
        {
          id: 'm5',
          originalText: 'She',
          category: 'GENDERED_PRONOUN',
          replacementPlaceholder: '[PRONOUN]',
          contextSnippet: 'She led QA reporting',
          confidence: 'HIGH',
          rationale: 'Third-person gendered pronoun.',
        },
      ],
      preservedContentSummary: 'Preserved QA reporting experience and domain skills.',
    },
  };

  const response = await anonymizeResumeWithGemini(
    request,
    async () => mockGeminiPayload
  );

  assert.equal(response.taskType, 'RESUME_ANONYMIZATION');
  assert.equal(response.processingStatus, 'COMPLETED');
  assert.equal('screeningAuditResult' in response, false);
  assert.equal('anonymizedText' in response.anonymizationResult, false);
  assert.equal(response.anonymizationResult.detectedIdentifiers.length, 5);

  for (const item of response.anonymizationResult.detectedIdentifiers) {
    assert.equal(
      fictionalResume.slice(item.startIndex, item.endIndex),
      item.originalText
    );
    // Backend must never auto-approve detections
    assert.equal(item.approved, false);
  }

  // Verify zero redactions occur unless user approves them
  const unapprovedResult = applyApprovedRedactions(
    fictionalResume,
    response.anonymizationResult.detectedIdentifiers as DetectedIdentifier[]
  );
  assert.equal(unapprovedResult.appliedCount, 0);
  assert.equal(unapprovedResult.anonymizedText, fictionalResume);

  // Verify user-approved items redact cleanly via src/utils/resumeRedaction.ts
  const userApproved = response.anonymizationResult.detectedIdentifiers.map(
    (item) => ({ ...item, approved: true })
  ) as DetectedIdentifier[];
  const redactedResult = applyApprovedRedactions(fictionalResume, userApproved);
  assert.equal(redactedResult.appliedCount, 5);
  assert.equal(
    redactedResult.anonymizedText,
    [
      '[HONORIFIC] [CANDIDATE_NAME]',
      '[CONTACT_INFO] | [CONTACT_INFO]',
      '[PRONOUN] led QA reporting for freight scheduling systems.',
    ].join('\n')
  );
});

test('excludes unselected categories returned unexpectedly by the model', () => {
  const resume =
    'Ms. Taylor Morgan\ntaylor.morgan@example-mail.test\nShe managed logistics.';

  const { detectedIdentifiers, validationSummary } =
    resolveAndValidateDetections(resume, ['NAME', 'GENDERED_PRONOUN'], [
      {
        id: '1',
        originalText: 'Ms.',
        category: 'HONORIFIC',
        replacementPlaceholder: '[HONORIFIC]',
        contextSnippet: 'Ms. Taylor Morgan',
        confidence: 'HIGH',
        rationale: 'Honorific title.',
      },
      {
        id: '2',
        originalText: 'Taylor Morgan',
        category: 'NAME',
        replacementPlaceholder: '[CANDIDATE_NAME]',
        contextSnippet: 'Ms. Taylor Morgan',
        confidence: 'HIGH',
        rationale: 'Candidate name.',
      },
      {
        id: '3',
        originalText: 'taylor.morgan@example-mail.test',
        category: 'CONTACT_INFO',
        replacementPlaceholder: '[CONTACT_INFO]',
        contextSnippet: 'taylor.morgan@example-mail.test',
        confidence: 'HIGH',
        rationale: 'Email address.',
      },
      {
        id: '4',
        originalText: 'She',
        category: 'GENDERED_PRONOUN',
        replacementPlaceholder: '[PRONOUN]',
        contextSnippet: 'She managed logistics.',
        confidence: 'HIGH',
        rationale: 'Gendered pronoun.',
      },
    ]);

  assert.equal(detectedIdentifiers.length, 2);
  assert.deepEqual(
    detectedIdentifiers.map((d) => d.category),
    ['NAME', 'GENDERED_PRONOUN']
  );
  assert.equal(validationSummary.excludedUnselectedCategory, 2);
});

test('matches unique text accurately and avoids partial-word false matches', () => {
  const resume = 'The analyst noted that he automated the regression suite.';
  const { detectedIdentifiers, validationSummary } =
    resolveAndValidateDetections(resume, ['GENDERED_PRONOUN'], [
      {
        id: '1',
        originalText: 'he',
        category: 'GENDERED_PRONOUN',
        replacementPlaceholder: '[PRONOUN]',
        contextSnippet: 'noted that he automated',
        confidence: 'HIGH',
        rationale: 'Third-person pronoun.',
      },
    ]);

  assert.equal(detectedIdentifiers.length, 1);
  assert.equal(detectedIdentifiers[0].startIndex, resume.indexOf(' he ') + 1);
  assert.equal(
    resume.slice(
      detectedIdentifiers[0].startIndex,
      detectedIdentifiers[0].endIndex
    ),
    'he'
  );
  assert.equal(validationSummary.excludedNotFound, 0);
});

test('uses contextSnippet to disambiguate repeated text with a clear context match', () => {
  const resume = [
    'Candidate: Jordan Rivera',
    'Experience:',
    'Operations Analyst — Jordan Freight Systems (2021-2024)',
    '- Jordan led weekly scheduling audits.',
  ].join('\n');

  const { detectedIdentifiers, validationSummary } =
    resolveAndValidateDetections(resume, ['NAME'], [
      {
        id: '1',
        originalText: 'Jordan',
        category: 'NAME',
        replacementPlaceholder: '[CANDIDATE_NAME]',
        contextSnippet: '- Jordan led weekly scheduling audits.',
        confidence: 'HIGH',
        rationale: 'Candidate given name referenced in accomplishment bullet.',
      },
      {
        id: '2',
        originalText: 'Jordan',
        category: 'NAME',
        replacementPlaceholder: '[CANDIDATE_NAME]',
        contextSnippet: 'Operations Analyst — Jordan Freight Systems',
        confidence: 'LOW',
        rationale:
          'Employer name matches candidate name; flagged with low confidence for review.',
      },
    ]);

  assert.equal(detectedIdentifiers.length, 2);
  assert.equal(validationSummary.excludedAmbiguousRepeated, 0);

  const employerMatch = detectedIdentifiers.find((d) =>
    d.contextSnippet.includes('Freight Systems')
  );
  const bulletMatch = detectedIdentifiers.find((d) =>
    d.contextSnippet.includes('weekly scheduling')
  );

  assert.ok(employerMatch);
  assert.ok(bulletMatch);
  assert.equal(employerMatch.isAmbiguous, true);
  assert.equal(bulletMatch.isAmbiguous, false);
  assert.equal(
    resume.slice(employerMatch.startIndex, employerMatch.endIndex),
    'Jordan'
  );
  assert.equal(
    resume.slice(bulletMatch.startIndex, bulletMatch.endIndex),
    'Jordan'
  );
});

test('marks/excludes repeated text with ambiguous context instead of guessing a position', () => {
  const resume = [
    '- She led QA planning.',
    '- She led QA planning.',
  ].join('\n');

  const request = validateResumeAnonymizationRequest({
    taskType: 'RESUME_ANONYMIZATION',
    text: resume,
    selectedCategories: ['GENDERED_PRONOUN'],
  });

  const response = buildValidatedAnonymizationResponse(
    request,
    {
      taskType: 'RESUME_ANONYMIZATION',
      processingStatus: 'COMPLETED',
      generalFeedback: 'Scan completed.',
      anonymizationResult: {
        detectedIdentifiers: [
          {
            id: '1',
            originalText: 'She',
            category: 'GENDERED_PRONOUN',
            replacementPlaceholder: '[PRONOUN]',
            contextSnippet: '- She led QA planning.',
            confidence: 'HIGH',
            rationale: 'Pronoun occurrence.',
          },
        ],
        preservedContentSummary: 'QA planning preserved.',
      },
    },
    'gemini-4-hydrogen'
  );

  assert.equal(response.anonymizationResult.detectedIdentifiers.length, 0);
  assert.equal(response.validationSummary.excludedAmbiguousRepeated, 1);
  assert.equal(response.validationSummary.ambiguousReviewRequired, 1);
  assert.match(response.generalFeedback, /ambiguous context/i);
});

test('excludes invalid or nonexistent detected text without inventing positions', () => {
  const resume = 'Morgan Lee\nBackend Software Engineer with Python and SQL.';
  const { detectedIdentifiers, validationSummary } =
    resolveAndValidateDetections(resume, ['NAME'], [
      {
        id: '1',
        originalText: 'Morgan Lee',
        category: 'NAME',
        replacementPlaceholder: '[CANDIDATE_NAME]',
        contextSnippet: 'Morgan Lee Backend',
        confidence: 'HIGH',
        rationale: 'Header name.',
      },
      {
        id: '2',
        originalText: 'Alex Nonexistent',
        category: 'NAME',
        replacementPlaceholder: '[CANDIDATE_NAME]',
        contextSnippet: 'Alex Nonexistent',
        confidence: 'HIGH',
        rationale: 'Hallucinated name.',
      },
    ]);

  assert.equal(detectedIdentifiers.length, 1);
  assert.equal(detectedIdentifiers[0].originalText, 'Morgan Lee');
  assert.equal(validationSummary.excludedNotFound, 1);
});

test('rejects overlapping and duplicate detection spans deterministically', () => {
  const resume = 'Ms. Clara Jordan\nSoftware Engineer';
  const { detectedIdentifiers, validationSummary } =
    resolveAndValidateDetections(resume, ['HONORIFIC', 'NAME'], [
      {
        id: '1',
        originalText: 'Clara Jordan',
        category: 'NAME',
        replacementPlaceholder: '[CANDIDATE_NAME]',
        contextSnippet: 'Ms. Clara Jordan',
        confidence: 'HIGH',
        rationale: 'Full candidate name.',
      },
      {
        id: '2',
        originalText: 'Clara Jordan',
        category: 'NAME',
        replacementPlaceholder: '[CANDIDATE_NAME]',
        contextSnippet: 'Ms. Clara Jordan',
        confidence: 'HIGH',
        rationale: 'Duplicate span.',
      },
      {
        id: '3',
        originalText: 'Jordan',
        category: 'NAME',
        replacementPlaceholder: '[CANDIDATE_NAME]',
        contextSnippet: 'Ms. Clara Jordan',
        confidence: 'MEDIUM',
        rationale: 'Overlapping sub-span.',
      },
      {
        id: '4',
        originalText: 'Ms.',
        category: 'HONORIFIC',
        replacementPlaceholder: '[HONORIFIC]',
        contextSnippet: 'Ms. Clara Jordan',
        confidence: 'HIGH',
        rationale: 'Honorific prefix.',
      },
    ]);

  assert.equal(detectedIdentifiers.length, 2);
  assert.deepEqual(
    detectedIdentifiers.map((d) => d.originalText),
    ['Ms.', 'Clara Jordan']
  );
  assert.equal(validationSummary.excludedDuplicate, 1);
  assert.equal(validationSummary.excludedOverlapping, 1);
});

test('rejects malformed Gemini output, task mismatch, screeningAuditResult, or rewritten resume fields', () => {
  const request = validateResumeAnonymizationRequest({
    taskType: 'RESUME_ANONYMIZATION',
    text: 'Jane Doe, Software Engineer.',
    selectedCategories: ['NAME'],
  });

  // Malformed JSON from Interaction response
  assert.throws(
    () => extractStructuredJsonFromInteraction({ output_text: '{bad-json' }),
    (err: unknown) =>
      err instanceof BridgetApiError &&
      err.code === 'INVALID_AI_RESPONSE' &&
      err.statusCode === 500
  );

  // Unexpected screeningAuditResult populated
  assert.throws(
    () =>
      buildValidatedAnonymizationResponse(
        request,
        {
          taskType: 'RESUME_ANONYMIZATION',
          processingStatus: 'COMPLETED',
          generalFeedback: 'Done',
          anonymizationResult: {
            detectedIdentifiers: [],
            preservedContentSummary: 'Preserved.',
          },
          screeningAuditResult: { inclusivityScore: 90 },
        },
        'gemini-4-hydrogen'
      ),
    (err: unknown) =>
      err instanceof BridgetApiError && err.code === 'INVALID_AI_RESPONSE'
  );

  // Unexpected rewritten resume field inside anonymizationResult
  assert.throws(
    () =>
      buildValidatedAnonymizationResponse(
        request,
        {
          taskType: 'RESUME_ANONYMIZATION',
          processingStatus: 'COMPLETED',
          generalFeedback: 'Done',
          anonymizationResult: {
            detectedIdentifiers: [],
            preservedContentSummary: 'Preserved.',
            anonymizedResume: 'Rewritten text should be rejected',
          },
        },
        'gemini-4-hydrogen'
      ),
    (err: unknown) =>
      err instanceof BridgetApiError && err.code === 'INVALID_AI_RESPONSE'
  );
});

test('POST /api/anonymize rejects invalid inputs and missing API key safely without leaking secrets or PII', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  try {
    await withTestServer(async (baseUrl) => {
      // 1. Empty text -> 400 INVALID_REQUEST
      const emptyRes = await fetch(`${baseUrl}/api/anonymize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskType: 'RESUME_ANONYMIZATION',
          text: '   ',
          selectedCategories: ['NAME'],
        }),
      });
      assert.equal(emptyRes.status, 400);
      const emptyBody = (await emptyRes.json()) as {
        error: { code: string; message: string };
      };
      assert.equal(emptyBody.error.code, 'INVALID_REQUEST');

      // 2. Screening taskType sent to /api/anonymize -> 400 INVALID_REQUEST
      const wrongTaskRes = await fetch(`${baseUrl}/api/anonymize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskType: 'SCREENING_AUDIT',
          text: 'Must have 10 years continuous experience.',
        }),
      });
      assert.equal(wrongTaskRes.status, 400);
      const wrongTaskBody = (await wrongTaskRes.json()) as {
        error: { code: string };
      };
      assert.equal(wrongTaskBody.error.code, 'INVALID_REQUEST');

      // 3. Invalid category -> 400 without echoing submitted PII
      const piiText = 'CONFIDENTIAL_NAME_RILEY_QUINN';
      const invalidCatRes = await fetch(`${baseUrl}/api/anonymize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskType: 'RESUME_ANONYMIZATION',
          text: piiText,
          selectedCategories: ['AGE'],
        }),
      });
      assert.equal(invalidCatRes.status, 400);
      const invalidCatRaw = await invalidCatRes.text();
      assert.equal(invalidCatRaw.includes(piiText), false);

      // 4. Valid request when GEMINI_API_KEY is missing -> 500 MISSING_API_KEY (avoids proxy 503 HTML interception; no silent simulation fallback)
      const missingKeyRes = await fetch(`${baseUrl}/api/anonymize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskType: 'RESUME_ANONYMIZATION',
          text: 'Ms. Clara Jordan\nQA Analyst with 5 years of SQL experience.',
          selectedCategories: ['NAME', 'HONORIFIC'],
        }),
      });
      assert.equal(missingKeyRes.status, 500);
      const missingKeyBody = (await missingKeyRes.json()) as {
        error: { code: string; message: string };
      };
      assert.equal(missingKeyBody.error.code, 'MISSING_API_KEY');
    });
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    }
  }

  // Verify Gemini API error mappings preserve safe codes without secret leakage
  const rateLimitErr = mapGeminiSdkError({
    status: 429,
    message: 'RESOURCE_EXHAUSTED for key AIzaSyFAKEKEY123456789012345',
    body: JSON.stringify({
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'Quota exceeded for metric',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.RetryInfo',
            retryDelay: '55146s',
          },
        ],
      },
    }),
  });
  assert.equal(rateLimitErr.code, 'RATE_LIMIT_OR_QUOTA');
  assert.equal(rateLimitErr.statusCode, 429);
  assert.equal(rateLimitErr.message.includes('AIzaSy'), false);
  assert.ok(rateLimitErr.message.includes('daily quota reset'));
  assert.ok(rateLimitErr.details?.includes('retryDelay=55146s'));

  const zeroQuotaErr = mapGeminiSdkError({
    status: 429,
    headers: new Headers({ 'retry-after': '24' }),
    error: {
      code: 429,
      status: 'RESOURCE_EXHAUSTED',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [
            {
              quotaMetric: 'generativelanguage.googleapis.com/generate_requests',
              quotaId: 'GenerateRequestsPerDayPerProjectPerModel',
              quotaValue: '0',
              quotaDimensions: { model: 'gemini-4-hydrogen' },
            },
          ],
        },
      ],
    },
  });
  assert.equal(zeroQuotaErr.code, 'RATE_LIMIT_OR_QUOTA');
  assert.ok(zeroQuotaErr.message.includes('limit: 0'));
  assert.ok(zeroQuotaErr.details?.some((d) => d.includes('quotaValue=0')));

  const freeTierDailyErr = mapGeminiSdkError({
    status: 429,
    message:
      'Rate limit exceeded for model gemini-4-hydrogen (limit: 20 requests per day on Free Tier). Please retry in 15h15m10s.',
    body: JSON.stringify({
      error: {
        code: 429,
        message:
          'Rate limit exceeded for model gemini-4-hydrogen (limit: 20 requests per day on Free Tier).',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.RetryInfo',
            retryDelay: '54910s',
          },
        ],
      },
    }),
  });
  assert.equal(freeTierDailyErr.code, 'RATE_LIMIT_OR_QUOTA');
  assert.ok(freeTierDailyErr.message.includes('Free Tier daily request limit'));
  assert.ok(
    freeTierDailyErr.details?.includes('quotaScope=free_tier_daily_limit')
  );

  const upstreamErr = mapGeminiSdkError({
    status: 500,
    message: 'Internal upstream error',
  });
  assert.equal(upstreamErr.code, 'GEMINI_API_ERROR');
  assert.equal(upstreamErr.statusCode, 500);
});

test('anonymizeResumeWithGemini propagates Gemini failures and never falls back to simulation', async () => {
  const request = validateResumeAnonymizationRequest({
    taskType: 'RESUME_ANONYMIZATION',
    text: 'Ms. Clara Jordan\nQA Analyst with SQL reporting experience.',
    selectedCategories: ['NAME', 'HONORIFIC'],
  });

  await assert.rejects(
    () =>
      anonymizeResumeWithGemini(request, async () => {
        throw mapGeminiSdkError({
          status: 429,
          message: 'RESOURCE_EXHAUSTED',
        });
      }),
    (err: unknown) =>
      err instanceof BridgetApiError &&
      err.code === 'RATE_LIMIT_OR_QUOTA' &&
      err.statusCode === 429
  );
});

test('extractStructuredJsonFromInteraction handles multi-part steps, markdown fences, and brief prose wrappers', () => {
  // 1. Multi-part model_output step + consecutive trailing model_output steps
  const multiPart = extractStructuredJsonFromInteraction({
    steps: [
      { type: 'thought', content: [] },
      {
        type: 'model_output',
        content: [{ type: 'text', text: '{"taskType":"RESUME_ANONYMIZATION",' }],
      },
      {
        type: 'model_output',
        content: [
          { type: 'text', text: '"processingStatus":"COMPLETED",' },
          { type: 'text', text: '"generalFeedback":"ok"}' },
        ],
      },
    ],
  }) as Record<string, unknown>;
  assert.equal(multiPart.taskType, 'RESUME_ANONYMIZATION');
  assert.equal(multiPart.processingStatus, 'COMPLETED');

  // 2. Markdown ```json fenced output
  const fenced = extractStructuredJsonFromInteraction({
    output_text: '```json\n{"taskType":"SCREENING_AUDIT","processingStatus":"COMPLETED","generalFeedback":"ok"}\n```',
  }) as Record<string, unknown>;
  assert.equal(fenced.taskType, 'SCREENING_AUDIT');

  // 3. Brief prose around JSON object
  const proseWrapped = extractStructuredJsonFromInteraction({
    steps: [
      {
        type: 'model_output',
        content: [
          {
            type: 'text',
            text: 'Here is the structured output:\n{"taskType":"RESUME_ANONYMIZATION","processingStatus":"COMPLETED","generalFeedback":"done"}\nEnd of output.',
          },
        ],
      },
    ],
  }) as Record<string, unknown>;
  assert.equal(proseWrapped.generalFeedback, 'done');
});

test('buildValidatedAnonymizationResponse tolerates benign null or omitted server-overwritten fields and empty cross-task object', () => {
  const resume = 'Ms. Clara Jordan\nQA Engineer.';
  const request = validateResumeAnonymizationRequest({
    taskType: 'RESUME_ANONYMIZATION',
    text: resume,
    selectedCategories: ['NAME', 'HONORIFIC'],
  });

  const response = buildValidatedAnonymizationResponse(
    request,
    {
      taskType: 'RESUME_ANONYMIZATION',
      processingStatus: 'COMPLETED',
      generalFeedback: null,
      model: 'gemini-4-hydrogen',
      screeningAuditResult: {},
      anonymizationResult: {
        preservedContentSummary: null,
        notes: 'Extra harmless field should be stripped safely.',
        detectedIdentifiers: [
          {
            id: '',
            originalText: 'Clara Jordan',
            category: 'name',
            replacementPlaceholder: '[NAME]',
            startIndex: 4,
            endIndex: 16,
            isAmbiguous: false,
            approved: true,
            contextSnippet: null,
            confidence: 'high',
            rationale: '',
          },
        ],
      },
    },
    'gemini-4-hydrogen'
  );

  assert.equal(response.anonymizationResult.detectedIdentifiers.length, 1);
  assert.equal(
    response.anonymizationResult.detectedIdentifiers[0].replacementPlaceholder,
    '[CANDIDATE_NAME]'
  );
  assert.equal(
    response.anonymizationResult.detectedIdentifiers[0].id,
    'det_1_4'
  );
  assert.ok(
    response.anonymizationResult.detectedIdentifiers[0].contextSnippet.includes(
      'Clara Jordan'
    )
  );
});

test('invokeBridgetGeminiInteractionWithMeta falls back to gemini-3.1-flash-lite on 429/503 and propagates errors cleanly', async () => {
  const { invokeBridgetGeminiInteractionWithMeta } = await import(
    '../services/geminiClient.ts'
  );
  const request = validateResumeAnonymizationRequest({
    taskType: 'RESUME_ANONYMIZATION',
    text: 'Ms. Clara Jordan\nQA Engineer.',
    selectedCategories: ['NAME', 'HONORIFIC'],
  });

  const calls: Array<Record<string, unknown>> = [];
  const fallbackSuccessClient = {
    interactions: {
      create: async (params: unknown) => {
        const rec = params as Record<string, unknown>;
        calls.push(rec);
        if (rec.model === 'gemini-4-hydrogen') {
          throw {
            status: 429,
            message: 'Rate limit exceeded for model gemini-4-hydrogen (limit: 20 requests per day on Free Tier).',
          };
        }
        return {
          output_text: JSON.stringify({
            taskType: 'RESUME_ANONYMIZATION',
            processingStatus: 'COMPLETED',
            generalFeedback: 'Done via fallback.',
            anonymizationResult: {
              detectedIdentifiers: [],
              preservedContentSummary: 'Preserved.',
            },
          }),
        };
      },
    },
  };

  const result = await invokeBridgetGeminiInteractionWithMeta(
    request,
    fallbackSuccessClient as never
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[0].model, 'gemini-4-hydrogen');
  assert.ok('generation_config' in calls[0]);
  assert.equal(calls[1].model, 'gemini-3.1-flash-lite');
  assert.equal('generation_config' in calls[1], false);
  assert.equal(result.model, 'gemini-3.1-flash-lite');

  // If both primary and fallback hit 429, propagate RATE_LIMIT_OR_QUOTA cleanly
  const bothRateLimitedClient = {
    interactions: {
      create: async () => {
        throw {
          status: 429,
          message: 'RESOURCE_EXHAUSTED',
        };
      },
    },
  };

  await assert.rejects(
    () =>
      invokeBridgetGeminiInteractionWithMeta(
        request,
        bothRateLimitedClient as never
      ),
    (err: unknown) =>
      err instanceof BridgetApiError &&
      err.code === 'RATE_LIMIT_OR_QUOTA' &&
      err.statusCode === 429
  );

  // If fallback model hits transient 503 high demand up to 4 times, retry and succeed
  let fallbackAttempts = 0;
  const transientFallbackClient = {
    interactions: {
      create: async (params: unknown) => {
        const rec = params as Record<string, unknown>;
        if (rec.model === 'gemini-4-hydrogen') {
          throw { status: 429, message: 'Rate limit exceeded' };
        }
        fallbackAttempts += 1;
        if (fallbackAttempts <= 3) {
          throw {
            status: 503,
            message: 'gemini-3.1-flash-lite is currently experiencing high demand.',
          };
        }
        return {
          output_text: JSON.stringify({
            taskType: 'RESUME_ANONYMIZATION',
            processingStatus: 'COMPLETED',
            generalFeedback: 'Recovered after brief 503.',
            anonymizationResult: {
              detectedIdentifiers: [],
              preservedContentSummary: 'Preserved.',
            },
          }),
        };
      },
    },
  };

  const recovered = await invokeBridgetGeminiInteractionWithMeta(
    request,
    transientFallbackClient as never
  );
  assert.equal(fallbackAttempts, 4);
  assert.equal(recovered.model, 'gemini-3.1-flash-lite');

  // When primary hits 429 and all fallback attempts hit 503, include primaryQuotaFallback=true
  const sustained503Client = {
    interactions: {
      create: async (params: unknown) => {
        const rec = params as Record<string, unknown>;
        if (rec.model === 'gemini-4-hydrogen') {
          throw { status: 429, message: 'Rate limit exceeded' };
        }
        throw {
          status: 503,
          message: 'gemini-3.1-flash-lite is currently experiencing high demand.',
        };
      },
    },
  };

  await assert.rejects(
    () =>
      invokeBridgetGeminiInteractionWithMeta(
        request,
        sustained503Client as never
      ),
    (err: unknown) =>
      err instanceof BridgetApiError &&
      err.code === 'GEMINI_API_ERROR' &&
      err.statusCode === 500 &&
      Boolean(err.details?.includes('primaryQuotaFallback=true'))
  );

  // Transient APIConnectionError ("Unable to make request: TypeError: fetch failed") retries and recovers
  let connAttempts = 0;
  const connErrorRecoveryClient = {
    interactions: {
      create: async (params: unknown) => {
        const rec = params as Record<string, unknown>;
        if (rec.model === 'gemini-4-hydrogen') {
          throw { status: 429, message: 'Rate limit exceeded' };
        }
        connAttempts += 1;
        if (connAttempts <= 2) {
          const err = new Error('Unable to make request: TypeError: fetch failed');
          err.name = 'APIConnectionError';
          throw err;
        }
        return {
          output_text: JSON.stringify({
            taskType: 'RESUME_ANONYMIZATION',
            processingStatus: 'COMPLETED',
            generalFeedback: 'Recovered after transient connection failure.',
            anonymizationResult: {
              detectedIdentifiers: [],
              preservedContentSummary: 'Preserved.',
            },
          }),
        };
      },
    },
  };

  const connRecovered = await invokeBridgetGeminiInteractionWithMeta(
    request,
    connErrorRecoveryClient as never
  );
  assert.equal(connAttempts, 3);
  assert.equal(connRecovered.model, 'gemini-3.1-flash-lite');

  const connErr = new Error('Unable to make request: TypeError: fetch failed');
  connErr.name = 'APIConnectionError';
  const mappedConnErr = mapGeminiSdkError(connErr);
  assert.equal(mappedConnErr.code, 'GEMINI_API_ERROR');
  assert.equal(mappedConnErr.statusCode, 500);
  assert.match(mappedConnErr.message, /network connection error/i);
});


