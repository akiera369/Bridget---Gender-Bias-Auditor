import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServerApp } from '../../server.ts';
import {
  FICTIONAL_SAMPLE_CRITERIA,
  FICTIONAL_SAMPLE_RESUME,
  FICTIONAL_SAMPLE_ROLE_CONTEXT,
} from '../constants/fictionalSamples.ts';
import {
  analyzeResumeWithApi,
  auditScreeningCriteriaWithApi,
  BridgetClientApiError,
} from '../services/bridgetApi.ts';
import { applyApprovedRedactions } from '../utils/resumeRedaction.ts';
import {
  applySingleRewriteSafely,
  buildInitialRevisedCriteria,
} from '../utils/inclusivityScoring.ts';
import { InclusivityScorePanel } from '../components/auditor/InclusivityScorePanel.tsx';
import { ScreeningFindingCard } from '../components/auditor/ScreeningFindingCard.tsx';
import { DashboardView } from '../components/dashboard/DashboardView.tsx';
import { Footer } from '../components/layout/Footer.tsx';
import { Navbar } from '../components/layout/Navbar.tsx';
import { PrivacyScopeModal } from '../components/modals/PrivacyScopeModal.tsx';
import { ResumeAnonymizationWorkspace } from '../components/workspaces/ResumeAnonymizationWorkspace.tsx';
import { ScreeningCriteriaAuditorWorkspace } from '../components/workspaces/ScreeningCriteriaAuditorWorkspace.tsx';

function createMockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>
): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    return Promise.resolve(handler(url, init));
  };
}

async function withExpressServer(
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const app = await createServerApp();
  const server = http.createServer(app);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
  }
}

function makeFourFactors(subScores = [80, 75, 85, 90]) {
  return [
    {
      key: 'genderedLanguageNeutrality',
      label: 'Gendered Language Neutrality',
      weightPercent: 35,
      subScore: subScores[0],
      justification: 'Language neutrality evaluated.',
    },
    {
      key: 'proxyBarrierAbsence',
      label: 'Proxy Barrier Absence',
      weightPercent: 30,
      subScore: subScores[1],
      justification: 'Proxy barrier exposure evaluated.',
    },
    {
      key: 'roleRelevanceNecessity',
      label: 'Role Relevance and Necessity',
      weightPercent: 25,
      subScore: subScores[2],
      justification: 'Role relevance evaluated.',
    },
    {
      key: 'objectiveCompetencyClarity',
      label: 'Objective Competency Clarity',
      weightPercent: 10,
      subScore: subScores[3],
      justification: 'Competency clarity evaluated.',
    },
  ];
}

test('Resume Anonymization integration: maps all 4 categories, forces unapproved initial state, preserves indices, and redacts only approved spans', async () => {
  const text = FICTIONAL_SAMPLE_RESUME;
  const msStart = text.indexOf('Ms.');
  const nameStart = text.indexOf('Clara Jordan');
  const emailStart = text.indexOf('clara.jordan@example-mail.test');
  const sheStart = text.indexOf('She ');
  const riverJordanStart = text.indexOf('Jordan River Logistics');

  let capturedBody: Record<string, unknown> | undefined;

  const mockFetch = createMockFetch((url, init) => {
    assert.equal(url, '/api/anonymize');
    assert.equal(init?.method, 'POST');
    capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;

    return new Response(
      JSON.stringify({
        taskType: 'RESUME_ANONYMIZATION',
        processingStatus: 'COMPLETED',
        generalFeedback: '4 identifiers validated; 1 repeated match excluded.',
        model: 'gemini-4-hydrogen',
        anonymizationResult: {
          preservedContentSummary:
            'Preserved all QA, Python, SQL, and degree credentials.',
          detectedIdentifiers: [
            {
              id: 'det_1',
              originalText: 'Ms.',
              category: 'HONORIFIC',
              replacementPlaceholder: '[HONORIFIC]',
              startIndex: msStart,
              endIndex: msStart + 3,
              contextSnippet: 'Ms. Clara Jordan',
              confidence: 'HIGH',
              rationale: 'Explicit honorific prefix.',
              isAmbiguous: false,
              approved: true,
            },
            {
              id: 'det_2',
              originalText: 'Clara Jordan',
              category: 'NAME',
              replacementPlaceholder: '[CANDIDATE_NAME]',
              startIndex: nameStart,
              endIndex: nameStart + 'Clara Jordan'.length,
              contextSnippet: 'Ms. Clara Jordan',
              confidence: 'HIGH',
              rationale: 'Candidate name in resume header.',
              isAmbiguous: false,
              approved: false,
            },
            {
              id: 'det_3',
              originalText: 'clara.jordan@example-mail.test',
              category: 'CONTACT_INFO',
              replacementPlaceholder: '[CONTACT_INFO]',
              startIndex: emailStart,
              endIndex: emailStart + 'clara.jordan@example-mail.test'.length,
              contextSnippet: 'clara.jordan@example-mail.test | (555)',
              confidence: 'HIGH',
              rationale: 'Email address.',
              isAmbiguous: false,
              approved: false,
            },
            {
              id: 'det_4',
              originalText: 'She',
              category: 'GENDERED_PRONOUN',
              replacementPlaceholder: '[PRONOUN]',
              startIndex: sheStart,
              endIndex: sheStart + 3,
              contextSnippet: 'software quality assurance. She led',
              confidence: 'HIGH',
              rationale: 'Gendered pronoun.',
              isAmbiguous: false,
              approved: false,
            },
            {
              id: 'det_5',
              originalText: 'Jordan',
              category: 'NAME',
              replacementPlaceholder: '[CANDIDATE_NAME]',
              startIndex: riverJordanStart,
              endIndex: riverJordanStart + 6,
              contextSnippet: 'Senior Operations Analyst — Jordan River Logistics',
              confidence: 'LOW',
              rationale:
                'Repeated surname token inside employer name; verify manually.',
              isAmbiguous: true,
              approved: false,
            },
          ],
        },
        validationSummary: {
          rawModelDetections: 6,
          validatedDetections: 5,
          ambiguousReviewRequired: 2,
          excludedNotFound: 0,
          excludedUnselectedCategory: 0,
          excludedAmbiguousRepeated: 1,
          excludedDuplicate: 0,
          excludedOverlapping: 0,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });

  const response = await analyzeResumeWithApi({
    text,
    selectedCategories: ['NAME', 'HONORIFIC', 'GENDERED_PRONOUN', 'CONTACT_INFO'],
    fetchImpl: mockFetch,
  });

  if (!capturedBody) {
    assert.fail('Expected request payload to be captured.');
  }
  const sentPayload: Record<string, unknown> = capturedBody;
  assert.equal(sentPayload.taskType, 'RESUME_ANONYMIZATION');
  assert.equal(sentPayload.text, text);
  assert.deepEqual(sentPayload.selectedCategories, [
    'NAME',
    'HONORIFIC',
    'GENDERED_PRONOUN',
    'CONTACT_INFO',
  ]);

  assert.equal(response.processingStatus, 'COMPLETED');
  assert.equal(response.detectedIdentifiers.length, 5);
  assert.equal(response.validationSummary.excludedAmbiguousRepeated, 1);

  for (const item of response.detectedIdentifiers) {
    assert.equal(item.approved, false);
    assert.equal(
      text.slice(item.startIndex, item.endIndex),
      item.originalText
    );
  }

  // Approve only header name; test Select All & Deselect All equivalence
  const allApproved = response.detectedIdentifiers.map((d) => ({
    ...d,
    approved: true,
  }));
  const allRedacted = applyApprovedRedactions(text, allApproved);
  assert.equal(allRedacted.appliedCount, 5);

  const noneApproved = allApproved.map((d) => ({ ...d, approved: false }));
  const noneRedacted = applyApprovedRedactions(text, noneApproved);
  assert.equal(noneRedacted.appliedCount, 0);
  assert.equal(noneRedacted.anonymizedText, text);

  const onlyNameApproved = response.detectedIdentifiers.map((item) =>
    item.id === 'det_2' ? { ...item, approved: true } : item
  );
  const redacted = applyApprovedRedactions(text, onlyNameApproved);
  assert.equal(redacted.appliedCount, 1);
  assert.equal(redacted.skippedAmbiguousCount, 1);
  assert.ok(redacted.anonymizedText.includes('Ms. [CANDIDATE_NAME]'));
  assert.ok(redacted.anonymizedText.includes('clara.jordan@example-mail.test'));
  assert.ok(redacted.anonymizedText.includes('Jordan River Logistics'));
  assert.ok(redacted.anonymizedText.includes('She led cross-functional'));
});

test('Resume Anonymization edge cases: repeated pronouns, no detections, invalid/overlapping spans filtered, OUT_OF_SCOPE and INSUFFICIENT_INPUT', async () => {
  const resumeWithRepeatedPronoun =
    'She automated regression checks.\nLater, She presented weekly KPI metrics.';
  const firstShe = resumeWithRepeatedPronoun.indexOf('She');
  const secondShe = resumeWithRepeatedPronoun.lastIndexOf('She');

  const repeatedAndBadSpansFetch = createMockFetch(
    () =>
      new Response(
        JSON.stringify({
          taskType: 'RESUME_ANONYMIZATION',
          processingStatus: 'COMPLETED',
          generalFeedback: 'Repeated pronouns resolved.',
          model: 'gemini-4-hydrogen',
          anonymizationResult: {
            preservedContentSummary: 'Skills preserved.',
            detectedIdentifiers: [
              {
                id: 'p1',
                originalText: 'She',
                category: 'GENDERED_PRONOUN',
                replacementPlaceholder: '[PRONOUN]',
                startIndex: firstShe,
                endIndex: firstShe + 3,
                contextSnippet: 'She automated regression',
                confidence: 'HIGH',
                rationale: 'First pronoun.',
                isAmbiguous: false,
                approved: false,
              },
              {
                id: 'p2',
                originalText: 'She',
                category: 'GENDERED_PRONOUN',
                replacementPlaceholder: '[PRONOUN]',
                startIndex: secondShe,
                endIndex: secondShe + 3,
                contextSnippet: 'Later, She presented',
                confidence: 'HIGH',
                rationale: 'Second pronoun.',
                isAmbiguous: false,
                approved: false,
              },
              {
                id: 'invalid_span',
                originalText: 'GhostName',
                category: 'NAME',
                replacementPlaceholder: '[CANDIDATE_NAME]',
                startIndex: 0,
                endIndex: 9, // does not match 'She autom'
                contextSnippet: 'GhostName',
                confidence: 'HIGH',
                rationale: 'Invalid span.',
                isAmbiguous: false,
                approved: false,
              },
              {
                id: 'overlapping_span',
                originalText: 'he',
                category: 'GENDERED_PRONOUN',
                replacementPlaceholder: '[PRONOUN]',
                startIndex: firstShe + 1,
                endIndex: firstShe + 3, // overlaps p1
                contextSnippet: 'She',
                confidence: 'LOW',
                rationale: 'Overlapping sub-span.',
                isAmbiguous: true,
                approved: false,
              },
            ],
          },
          validationSummary: {
            rawModelDetections: 4,
            validatedDetections: 4,
            ambiguousReviewRequired: 0,
            excludedNotFound: 0,
            excludedUnselectedCategory: 0,
            excludedAmbiguousRepeated: 0,
            excludedDuplicate: 0,
            excludedOverlapping: 0,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
  );

  const res = await analyzeResumeWithApi({
    text: resumeWithRepeatedPronoun,
    selectedCategories: ['GENDERED_PRONOUN'],
    fetchImpl: repeatedAndBadSpansFetch,
  });

  // Invalid unselected/non-matching span + overlapping span must be filtered out
  assert.equal(res.detectedIdentifiers.length, 2);
  assert.equal(res.validationSummary.excludedNotFound, 1);
  assert.equal(res.validationSummary.excludedOverlapping, 1);

  // Approving only the second "She" leaves the first "She" untouched
  const approvedSecondOnly = res.detectedIdentifiers.map((d, i) => ({
    ...d,
    approved: i === 1,
  }));
  const redacted = applyApprovedRedactions(
    resumeWithRepeatedPronoun,
    approvedSecondOnly
  );
  assert.equal(
    redacted.anonymizedText,
    'She automated regression checks.\nLater, [PRONOUN] presented weekly KPI metrics.'
  );

  // Test zero detections, OUT_OF_SCOPE, and INSUFFICIENT_INPUT
  for (const status of ['COMPLETED', 'OUT_OF_SCOPE', 'INSUFFICIENT_INPUT'] as const) {
    const statusFetch = createMockFetch(
      () =>
        new Response(
          JSON.stringify({
            taskType: 'RESUME_ANONYMIZATION',
            processingStatus: status,
            generalFeedback: `Status: ${status}`,
            model: 'gemini-4-hydrogen',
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
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    );

    const statusRes = await analyzeResumeWithApi({
      text: 'SQL analyst with 5 years experience.',
      selectedCategories: ['NAME'],
      fetchImpl: statusFetch,
    });
    assert.equal(statusRes.processingStatus, status);
    assert.equal(statusRes.detectedIdentifiers.length, 0);
  }
});

test('Screening Criteria Auditor integration: full/partial/missing Role Context, authoritative score, multiple rewrites, NO_FINDINGS, OUT_OF_SCOPE, INSUFFICIENT_INPUT', async () => {
  const criteria = FICTIONAL_SAMPLE_CRITERIA;
  const flagged1 =
    'Must be a female administrative coordinator to maintain a welcoming front-office presence.';
  const flagged2 =
    'Applicants must have zero employment gaps exceeding 3 months over the past 5 years.';
  const start1 = criteria.indexOf(flagged1);
  const start2 = criteria.indexOf(flagged2);

  const payloadsSent: Array<Record<string, unknown>> = [];

  const mockFetch = createMockFetch((url, init) => {
    assert.equal(url, '/api/audit');
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    payloadsSent.push(body);

    const hasRole = Boolean(body.roleContext);
    return new Response(
      JSON.stringify({
        taskType: 'SCREENING_AUDIT',
        processingStatus: 'COMPLETED',
        auditStatus: 'COMPLETED',
        generalFeedback: hasRole
          ? 'Evaluated against provided Role Context.'
          : 'Evaluated without optional Role Context.',
        model: 'gemini-4-hydrogen',
        roleContextUsed: hasRole,
        screeningAuditResult: {
          inclusivityScore: 54,
          scoreDisclaimer:
            'This 0–100 score is an indicative design-based assessment calculated using proposed rubric weights (35% / 30% / 25% / 10%).',
          scoreBreakdown: makeFourFactors([40, 35, 76, 90]),
          findings: [
            {
              id: 'finding_1',
              flaggedText: flagged1,
              startIndex: start1,
              endIndex: start1 + flagged1.length,
              biasCategory: 'Irrelevant Requirement',
              riskLevel: 'HIGH',
              explanation: 'Gender-specific requirement excludes qualified applicants.',
              uncertaintyNote: 'No occupational necessity indicated.',
              recommendedRewrite:
                'Must demonstrate front-office communication and visitor coordination skills.',
              rewriteRationale: 'Replaces gender condition with job skills.',
            },
            {
              id: 'finding_2',
              flaggedText: flagged2,
              startIndex: start2,
              endIndex: start2 + flagged2.length,
              biasCategory: 'Proxy Barrier',
              riskLevel: 'HIGH',
              explanation: 'Employment gap penalties skew against caregiving breaks.',
              uncertaintyNote: 'Evaluate current readiness directly.',
              recommendedRewrite:
                'Demonstrates readiness to apply current office workflows.',
              rewriteRationale: 'Measures job readiness.',
            },
          ],
          originalCriteriaSnapshot: criteria,
          suggestedRevisedCriteria: criteria
            .replace(
              flagged1,
              'Must demonstrate front-office communication and visitor coordination skills.'
            )
            .replace(
              flagged2,
              'Demonstrates readiness to apply current office workflows.'
            ),
        },
        validationSummary: {
          rawModelFindings: 3,
          validatedFindings: 2,
          excludedNotFound: 0,
          excludedAmbiguousRepeated: 1,
          excludedDuplicate: 0,
          excludedOverlapping: 0,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });

  const withoutContext = await auditScreeningCriteriaWithApi({
    text: criteria,
    roleContext: { jobTitle: '', mainResponsibilities: '' },
    fetchImpl: mockFetch,
  });

  const partialTitleOnly = await auditScreeningCriteriaWithApi({
    text: criteria,
    roleContext: { jobTitle: 'Administrative Coordinator', mainResponsibilities: '' },
    fetchImpl: mockFetch,
  });

  const withFullContext = await auditScreeningCriteriaWithApi({
    text: criteria,
    roleContext: FICTIONAL_SAMPLE_ROLE_CONTEXT,
    fetchImpl: mockFetch,
  });

  assert.equal('roleContext' in payloadsSent[0], false);
  assert.deepEqual(payloadsSent[1].roleContext, {
    jobTitle: 'Administrative Coordinator',
  });
  assert.deepEqual(payloadsSent[2].roleContext, FICTIONAL_SAMPLE_ROLE_CONTEXT);

  assert.equal(withoutContext.roleContextUsed, false);
  assert.equal(partialTitleOnly.roleContextUsed, true);
  assert.equal(withFullContext.roleContextUsed, true);
  assert.equal(withFullContext.inclusivityScore, withoutContext.inclusivityScore);
  assert.equal(withFullContext.inclusivityScore, 54);
  assert.equal(withFullContext.validationSummary.excludedAmbiguousRepeated, 1);

  // Applying multiple rewrites individually in reverse order / out of order preserves exact offsets
  const oneApplied = buildInitialRevisedCriteria(
    withFullContext.originalCriteriaSnapshot,
    [withFullContext.findings[1]]
  );
  assert.ok(oneApplied.includes(flagged1)); // First item untouched
  assert.ok(
    oneApplied.includes('Demonstrates readiness to apply current office workflows.')
  );

  const bothApplied = buildInitialRevisedCriteria(
    withFullContext.originalCriteriaSnapshot,
    withFullContext.findings
  );
  assert.equal(bothApplied, withFullContext.suggestedRevisedCriteria);

  const manualEditOutcome = applySingleRewriteSafely(
    bothApplied + '\n6. Maintain office supply inventory.',
    withFullContext.findings[0]
  );
  assert.equal(manualEditOutcome.status, 'NOT_FOUND');

  // NO_FINDINGS, OUT_OF_SCOPE, INSUFFICIENT_INPUT
  const noFindingsFetch = createMockFetch(
    () =>
      new Response(
        JSON.stringify({
          taskType: 'SCREENING_AUDIT',
          processingStatus: 'COMPLETED',
          auditStatus: 'NO_FINDINGS',
          generalFeedback: 'All criteria are objective and job-related.',
          model: 'gemini-4-hydrogen',
          roleContextUsed: false,
          screeningAuditResult: {
            inclusivityScore: 95,
            scoreDisclaimer: 'Indicative score disclaimer.',
            scoreBreakdown: makeFourFactors([98, 95, 92, 94]),
            findings: [],
            originalCriteriaSnapshot: 'Verify weekly vendor invoices.',
            suggestedRevisedCriteria: 'Verify weekly vendor invoices.',
          },
          validationSummary: {
            rawModelFindings: 0,
            validatedFindings: 0,
            excludedNotFound: 0,
            excludedAmbiguousRepeated: 0,
            excludedDuplicate: 0,
            excludedOverlapping: 0,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
  );
  const cleanRes = await auditScreeningCriteriaWithApi({
    text: 'Verify weekly vendor invoices.',
    fetchImpl: noFindingsFetch,
  });
  assert.equal(cleanRes.status, 'NO_FINDINGS');
  assert.equal(cleanRes.inclusivityScore, 95);

  for (const scopeStatus of ['OUT_OF_SCOPE', 'INSUFFICIENT_INPUT'] as const) {
    const scopeFetch = createMockFetch(
      () =>
        new Response(
          JSON.stringify({
            taskType: 'SCREENING_AUDIT',
            processingStatus: scopeStatus,
            auditStatus: scopeStatus,
            generalFeedback: `Boundary: ${scopeStatus}`,
            model: 'gemini-4-hydrogen',
            roleContextUsed: false,
            screeningAuditResult: {
              inclusivityScore: 0,
              scoreDisclaimer: 'Indicative score disclaimer.',
              scoreBreakdown: [],
              findings: [],
              originalCriteriaSnapshot: 'Job advertisement text.',
              suggestedRevisedCriteria: 'Job advertisement text.',
            },
            validationSummary: {
              rawModelFindings: 0,
              validatedFindings: 0,
              excludedNotFound: 0,
              excludedAmbiguousRepeated: 0,
              excludedDuplicate: 0,
              excludedOverlapping: 0,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    );
    const scopeRes = await auditScreeningCriteriaWithApi({
      text: 'Job advertisement text.',
      fetchImpl: scopeFetch,
    });
    assert.equal(scopeRes.processingStatus, scopeStatus);
    assert.equal(scopeRes.status, scopeStatus);
  }
});

test('Invalid score values, malformed responses, aborted requests, and all HTTP/network errors are handled safely without simulator fallback', async () => {
  // 1. Invalid inclusivityScore (> 100 or negative)
  for (const badScore of [120, -1]) {
    const badScoreFetch = createMockFetch(
      () =>
        new Response(
          JSON.stringify({
            taskType: 'SCREENING_AUDIT',
            processingStatus: 'COMPLETED',
            auditStatus: 'COMPLETED',
            generalFeedback: 'Done',
            model: 'gemini-4-hydrogen',
            roleContextUsed: false,
            screeningAuditResult: {
              inclusivityScore: badScore,
              scoreDisclaimer: 'Disclaimer',
              scoreBreakdown: makeFourFactors(),
              findings: [],
              originalCriteriaSnapshot: 'Verify invoices.',
              suggestedRevisedCriteria: 'Verify invoices.',
            },
            validationSummary: {
              rawModelFindings: 0,
              validatedFindings: 0,
              excludedNotFound: 0,
              excludedAmbiguousRepeated: 0,
              excludedDuplicate: 0,
              excludedOverlapping: 0,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    );
    await assert.rejects(
      () =>
        auditScreeningCriteriaWithApi({
          text: 'Verify invoices.',
          fetchImpl: badScoreFetch,
        }),
      (err: unknown) =>
        err instanceof BridgetClientApiError && err.code === 'INVALID_AI_RESPONSE'
    );
  }

  // 2. Empty scoreBreakdown on COMPLETED response
  const emptyBreakdownFetch = createMockFetch(
    () =>
      new Response(
        JSON.stringify({
          taskType: 'SCREENING_AUDIT',
          processingStatus: 'COMPLETED',
          auditStatus: 'COMPLETED',
          generalFeedback: 'Done',
          model: 'gemini-4-hydrogen',
          roleContextUsed: false,
          screeningAuditResult: {
            inclusivityScore: 80,
            scoreDisclaimer: 'Disclaimer',
            scoreBreakdown: [],
            findings: [],
            originalCriteriaSnapshot: 'Verify invoices.',
            suggestedRevisedCriteria: 'Verify invoices.',
          },
          validationSummary: {
            rawModelFindings: 0,
            validatedFindings: 0,
            excludedNotFound: 0,
            excludedAmbiguousRepeated: 0,
            excludedDuplicate: 0,
            excludedOverlapping: 0,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
  );
  await assert.rejects(
    () =>
      auditScreeningCriteriaWithApi({
        text: 'Verify invoices.',
        fetchImpl: emptyBreakdownFetch,
      }),
    (err: unknown) =>
      err instanceof BridgetClientApiError && err.code === 'INVALID_AI_RESPONSE'
  );

  // 3. All API error codes + non-JSON + network failure
  const errorCases: Array<{
    status: number;
    code: string;
    expectedRetryable: boolean;
  }> = [
    { status: 503, code: 'MISSING_API_KEY', expectedRetryable: true },
    { status: 429, code: 'RATE_LIMIT_OR_QUOTA', expectedRetryable: true },
    { status: 502, code: 'GEMINI_API_ERROR', expectedRetryable: true },
    { status: 502, code: 'INVALID_AI_RESPONSE', expectedRetryable: true },
    { status: 400, code: 'INVALID_REQUEST', expectedRetryable: false },
    { status: 400, code: 'UNSUPPORTED_TASK_TYPE', expectedRetryable: false },
    { status: 404, code: 'NOT_FOUND', expectedRetryable: true },
    { status: 500, code: 'INTERNAL_SERVER_ERROR', expectedRetryable: true },
  ];

  for (const testCase of errorCases) {
    const fetchWithErr = createMockFetch(
      () =>
        new Response(
          JSON.stringify({
            error: {
              code: testCase.code,
              message: 'Raw internal detail AIzaSyShouldNotLeak123456',
            },
          }),
          { status: testCase.status, headers: { 'Content-Type': 'application/json' } }
        )
    );

    await assert.rejects(
      () =>
        auditScreeningCriteriaWithApi({
          text: 'Must verify invoices.',
          fetchImpl: fetchWithErr,
        }),
      (err: unknown) =>
        err instanceof BridgetClientApiError &&
        err.code === testCase.code &&
        err.retryable === testCase.expectedRetryable &&
        !err.message.includes('AIzaSy')
    );
  }

  // Verify safe RATE_LIMIT_OR_QUOTA details surface helpful guidance without leaking raw strings
  const dailyQuotaFetch = createMockFetch(
    () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'RATE_LIMIT_OR_QUOTA',
            message: 'AIzaSyShouldStillNeverLeak999',
            details: ['quotaScope=free_tier_daily_limit', 'retryDelay=55146s'],
          },
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      )
  );
  await assert.rejects(
    () =>
      auditScreeningCriteriaWithApi({
        text: 'Must verify invoices.',
        fetchImpl: dailyQuotaFetch,
      }),
    (err: unknown) =>
      err instanceof BridgetClientApiError &&
      err.code === 'RATE_LIMIT_OR_QUOTA' &&
      err.message.includes('Free Tier daily request quota') &&
      !err.message.includes('AIzaSy')
  );

  const highDemandFetch = createMockFetch(
    () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'GEMINI_API_ERROR',
            message: 'AIzaSyShouldStillNeverLeak999',
            details: ['upstreamStatus=503', 'googleStatus=UNAVAILABLE'],
          },
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } }
      )
  );
  await assert.rejects(
    () =>
      auditScreeningCriteriaWithApi({
        text: 'Must verify invoices.',
        fetchImpl: highDemandFetch,
      }),
    (err: unknown) =>
      err instanceof BridgetClientApiError &&
      err.code === 'GEMINI_API_ERROR' &&
      err.message.includes('high demand') &&
      !err.message.includes('AIzaSy')
  );

  const primaryQuotaFallback503Fetch = createMockFetch(
    () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'GEMINI_API_ERROR',
            message: 'Fallback unavailable',
            details: [
              'upstreamStatus=503',
              'googleStatus=UNAVAILABLE',
              'primaryQuotaFallback=true',
            ],
          },
        }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      )
  );
  await assert.rejects(
    () =>
      auditScreeningCriteriaWithApi({
        text: 'Must verify invoices.',
        fetchImpl: primaryQuotaFallback503Fetch,
      }),
    (err: unknown) =>
      err instanceof BridgetClientApiError &&
      err.code === 'GEMINI_API_ERROR' &&
      err.message.includes('Free Tier quota') &&
      err.message.includes('Settings > Secrets')
  );

  const networkFailFetch = createMockFetch(() =>
    Promise.reject(new TypeError('Failed to fetch'))
  );
  await assert.rejects(
    () =>
      analyzeResumeWithApi({
        text: FICTIONAL_SAMPLE_RESUME,
        selectedCategories: ['NAME'],
        fetchImpl: networkFailFetch,
      }),
    (err: unknown) =>
      err instanceof BridgetClientApiError && err.code === 'NETWORK_ERROR'
  );

  const htmlProxyFetch = createMockFetch(
    () =>
      new Response('<!doctype html><html><body>Sign in</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })
  );
  await assert.rejects(
    () =>
      analyzeResumeWithApi({
        text: FICTIONAL_SAMPLE_RESUME,
        selectedCategories: ['NAME'],
        fetchImpl: htmlProxyFetch,
      }),
    (err: unknown) =>
      err instanceof BridgetClientApiError &&
      err.code === 'NETWORK_ERROR' &&
      err.message.includes('HTML page')
  );

  const htmlGateway503Fetch = createMockFetch(
    () =>
      new Response('<!doctype html><html><body>503</body></html>', {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })
  );
  await assert.rejects(
    () =>
      analyzeResumeWithApi({
        text: FICTIONAL_SAMPLE_RESUME,
        selectedCategories: ['NAME'],
        fetchImpl: htmlGateway503Fetch,
      }),
    (err: unknown) =>
      err instanceof BridgetClientApiError &&
      err.code === 'GEMINI_API_ERROR' &&
      err.message.includes('temporary service error')
  );

  // 4. Aborted request propagates AbortError cleanly (never surfaces fake success or network error)
  const controller = new AbortController();
  controller.abort();
  const abortFetch = createMockFetch((_url, init) => {
    assert.equal(init?.signal?.aborted, true);
    return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
  });
  await assert.rejects(
    () =>
      analyzeResumeWithApi({
        text: FICTIONAL_SAMPLE_RESUME,
        selectedCategories: ['NAME'],
        signal: controller.signal,
        fetchImpl: abortFetch,
      }),
    (err: unknown) =>
      err instanceof Error && err.name === 'AbortError'
  );

  // 5. Real Express server round-trips for /api/health, 400, 404, 503, and Cache-Control: no-store
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  try {
    await withExpressServer(async (baseUrl) => {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get('cache-control'), 'no-store');
      const healthJson = (await healthRes.json()) as {
        status: string;
        model: string;
        statelessStorage: boolean;
      };
      assert.equal(healthJson.status, 'ok');
      assert.equal(healthJson.model, 'gemini-4-hydrogen');
      assert.equal(healthJson.statelessStorage, true);

      const unknownRes = await fetch(`${baseUrl}/api/unknown-route`, {
        method: 'POST',
      });
      assert.equal(unknownRes.status, 404);
      assert.equal(unknownRes.headers.get('cache-control'), 'no-store');

      const proxyFetch: typeof fetch = (input, init) =>
        fetch(`${baseUrl}${String(input)}`, init);

      await assert.rejects(
        () =>
          analyzeResumeWithApi({
            text: FICTIONAL_SAMPLE_RESUME,
            selectedCategories: ['NAME'],
            fetchImpl: proxyFetch,
          }),
        (err: unknown) =>
          err instanceof BridgetClientApiError && err.code === 'MISSING_API_KEY'
      );

      await assert.rejects(
        () =>
          auditScreeningCriteriaWithApi({
            text: FICTIONAL_SAMPLE_CRITERIA,
            fetchImpl: proxyFetch,
          }),
        (err: unknown) =>
          err instanceof BridgetClientApiError && err.code === 'MISSING_API_KEY'
      );
    });
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    }
  }
});

test('All layout, dashboard, modal, workspace, and auditor UI components render cleanly without prototype simulation notices or broken design tokens', () => {
  const navHtml = renderToStaticMarkup(
    React.createElement(Navbar, {
      activeView: 'dashboard',
      onNavigate: () => {},
      onOpenPrivacyModal: () => {},
    })
  );
  assert.ok(navHtml.includes('Bridget'));
  assert.ok(navHtml.includes('Resume Anonymization'));
  assert.ok(navHtml.includes('Screening Criteria Auditor'));
  assert.ok(navHtml.includes('Privacy &amp; Scope'));

  const dashHtml = renderToStaticMarkup(
    React.createElement(DashboardView, { onNavigate: () => {} })
  );
  assert.ok(dashHtml.includes('Fairer screening starts here.'));
  assert.ok(dashHtml.includes('#AFA3D6'));
  assert.ok(dashHtml.includes('store: false'));
  assert.ok(dashHtml.includes('do not guarantee the absence of discrimination'));

  const modalHtml = renderToStaticMarkup(
    React.createElement(PrivacyScopeModal, { isOpen: true, onClose: () => {} })
  );
  assert.ok(modalHtml.includes('Privacy &amp; Project Scope'));
  assert.ok(modalHtml.includes('does not persist submitted resumes'));
  assert.ok(modalHtml.includes('cannot independently verify or guarantee'));
  assert.equal(/in the full system/i.test(modalHtml), false);

  const footerHtml = renderToStaticMarkup(React.createElement(Footer));
  assert.ok(footerHtml.includes('Bridget'));
  assert.equal(/prototype/i.test(footerHtml), false);
  assert.ok(footerHtml.includes('Human review required'));

  const resumeHtml = renderToStaticMarkup(
    React.createElement(ResumeAnonymizationWorkspace, {
      onNavigate: () => {},
    })
  );
  assert.ok(resumeHtml.includes('Resume Anonymization'));
  assert.ok(resumeHtml.includes('never inferring applicant gender'));
  assert.equal(/prototype simulation/i.test(resumeHtml), false);
  assert.equal(/not yet connected to google gemini/i.test(resumeHtml), false);

  const auditorHtml = renderToStaticMarkup(
    React.createElement(ScreeningCriteriaAuditorWorkspace, {
      onNavigate: () => {},
    })
  );
  assert.ok(auditorHtml.includes('Screening Criteria Auditor'));
  assert.ok(auditorHtml.includes('not legal determinations or guarantees'));
  assert.equal(/prototype simulation/i.test(auditorHtml), false);
  assert.equal(/simulated service/i.test(auditorHtml), false);

  const scoreHtml = renderToStaticMarkup(
    React.createElement(InclusivityScorePanel, {
      score: 72,
      scoreBreakdown: makeFourFactors([80, 70, 65, 75]) as never,
      scoreDisclaimer: 'Custom backend disclaimer text.',
    })
  );
  assert.ok(scoreHtml.includes('Custom backend disclaimer text.'));
  assert.equal(/simulated/i.test(scoreHtml), false);

  const cardHtml = renderToStaticMarkup(
    React.createElement(ScreeningFindingCard, {
      finding: {
        id: 'f1',
        flaggedText: 'energetic personality fit',
        startIndex: 0,
        endIndex: 25,
        biasCategory: 'Subjective Evaluation',
        riskLevel: 'LOW',
        explanation: 'Subjective phrasing.',
        uncertaintyNote: 'Clarify observable communication tasks.',
        recommendedRewrite: 'Clear stakeholder communication.',
        rewriteRationale: 'Observable behavior.',
      },
      isSelected: false,
      isApplied: true,
      onSelect: () => {},
      onApplyRewrite: () => {},
    })
  );
  assert.ok(cardHtml.includes('Additional manual review advised'));
  assert.ok(cardHtml.includes('Rewrite Applied'));
  assert.equal(/simulated/i.test(cardHtml), false);
});
