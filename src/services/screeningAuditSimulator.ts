import {
  BiasCategory,
  RiskLevel,
  RoleContextInput,
  ScoreFactor,
  ScreeningAuditResult,
  ScreeningFinding,
} from '../types/audit';
import {
  APPROVED_RUBRIC_WEIGHTS,
  buildInitialRevisedCriteria,
  calculateWeightedInclusivityScore,
} from '../utils/inclusivityScoring';

export const FICTIONAL_SAMPLE_ROLE_CONTEXT: RoleContextInput = {
  jobTitle: 'Administrative Coordinator',
  mainResponsibilities:
    'Coordinate meeting schedules, verify vendor invoices, maintain office supply records, and prepare weekly spreadsheet summaries for operations leadership.',
};

export const FICTIONAL_SAMPLE_CRITERIA = `1. Must be a female administrative coordinator to maintain a welcoming front-office presence.
2. Applicants must have zero employment gaps exceeding 3 months over the past 5 years.
3. Must possess 10+ years of uninterrupted corporate office administration experience.
4. Candidate should demonstrate a commanding presence and energetic personality fit for a fast-paced office.
5. Must be able to verify vendor invoices, manage shared calendars, and prepare weekly budget spreadsheets.`;

interface ContextualRule {
  idPrefix: string;
  pattern: RegExp;
  biasCategory: BiasCategory;
  riskLevel: RiskLevel;
  evaluate: (
    matchedClause: string,
    roleContext: RoleContextInput
  ) => {
    shouldFlag: boolean;
    explanation: string;
    uncertaintyNote: string;
    recommendedRewrite: string;
    rewriteRationale: string;
    riskOverride?: RiskLevel;
  };
}

const CONTEXTUAL_RULES: ContextualRule[] = [
  {
    idPrefix: 'gender_pref',
    pattern:
      /[^\n.!?]*\b(?:must be (?:a )?(?:female|male|woman|man)|prefer(?:red|s)? (?:female|male|women|men) candidates?)\b[^\n.!?]*[.!?]?/gi,
    biasCategory: 'Irrelevant Requirement',
    riskLevel: 'HIGH',
    evaluate: (_matched, roleContext) => {
      const hasRole = roleContext.jobTitle.trim().length > 0;
      return {
        shouldFlag: true,
        explanation: `Specifying a candidate's gender without an exceptional, documented occupational necessity introduces direct gender exclusion into screening${
          hasRole ? ` for the ${roleContext.jobTitle.trim()} role` : ''
        }.`,
        uncertaintyNote:
          'Unless a legally recognized bona fide occupational requirement applies in a specific jurisdiction (not indicated here), gender preferences should be removed in favor of job duties.',
        recommendedRewrite:
          'Must demonstrate professional communication skills and readiness to greet visitors and coordinate front-office inquiries.',
        rewriteRationale:
          'Replaces a gender-specific condition with observable communication and front-office competencies.',
      };
    },
  },
  {
    idPrefix: 'career_gap',
    pattern:
      /[^\n.!?]*\b(?:zero (?:employment )?gaps?|no (?:employment )?gaps?|unexplained (?:career|employment) gap|continuous employment)\b[^\n.!?]*[.!?]?/gi,
    biasCategory: 'Proxy Barrier',
    riskLevel: 'HIGH',
    evaluate: () => ({
      shouldFlag: true,
      explanation:
        'Automatic penalties for employment gaps act as a gender-skewed proxy barrier, disproportionately screening out applicants who took caregiving, parental, or medical leave without measuring current capability.',
      uncertaintyNote:
        'If recency of specific regulatory knowledge is important, current readiness can be evaluated directly rather than disqualifying applicants based on gap length.',
      recommendedRewrite:
        'Please describe your relevant administrative or coordination experience and readiness to apply current office workflows in this role.',
      rewriteRationale:
        'Evaluates relevant skills and job readiness without imposing an arbitrary continuous-employment penalty.',
    }),
  },
  {
    idPrefix: 'excessive_years',
    pattern:
      /[^\n.!?]*\b(?:1[0-9]|[89])\+?\s*years?\b[^\n.!?]*\b(?:experience|administration|background)\b[^\n.!?]*[.!?]?/gi,
    biasCategory: 'Unnecessary Qualification',
    riskLevel: 'MEDIUM',
    evaluate: (_matched, roleContext) => {
      const hasRole =
        roleContext.jobTitle.trim().length > 0 ||
        roleContext.mainResponsibilities.trim().length > 0;
      return {
        shouldFlag: true,
        explanation:
          'Requiring an extensive fixed number of uninterrupted years of experience can unnecessarily filter out qualified candidates with career breaks or non-traditional paths when practical proficiency is the true requirement.',
        uncertaintyNote: hasRole
          ? `Based on the provided role context (${roleContext.jobTitle.trim() || 'listed duties'}), routine coordination tasks can typically be validated through demonstrated competencies rather than a 10+ year threshold.`
          : 'No role context was provided; if this is an executive-level governance role, substantial depth may be justified, though competency-based phrasing remains clearer.',
        recommendedRewrite:
          'Demonstrates solid proficiency in office coordination, calendar management, and multi-stakeholder administrative workflows.',
        rewriteRationale:
          'Focuses on verifiable administrative competencies rather than an arbitrary tenure threshold.',
      };
    },
  },
  {
    idPrefix: 'stereotype_or_subjective',
    pattern:
      /[^\n.!?]*\b(?:commanding presence|aggressive|dominant|manpower|nurturing demeanor|maternal|young and energetic|energetic personality fit|culture fit)\b[^\n.!?]*[.!?]?/gi,
    biasCategory: 'Subjective Evaluation',
    riskLevel: 'MEDIUM',
    evaluate: (matched) => {
      const lower = matched.toLowerCase();
      const isStereotype =
        /\b(commanding|aggressive|dominant|manpower|nurturing|maternal)\b/.test(
          lower
        );
      return {
        shouldFlag: true,
        riskOverride: isStereotype ? 'MEDIUM' : 'LOW',
        explanation: isStereotype
          ? 'Traits like "commanding presence" or "nurturing demeanor" reflect gender-coded stereotypes and subjective personality impressions that vary across evaluators.'
          : 'Subjective phrasing such as "energetic personality fit" or "culture fit" lacks observable evaluation anchors and can invite unconscious bias during screening.',
        uncertaintyNote:
          'Communication poise and responsiveness can be valid job needs when framed as specific, observable workplace behaviors rather than personality labels.',
        recommendedRewrite:
          'Demonstrates clear written and verbal communication and collaborates effectively with team members and visitors under daily operational timelines.',
        rewriteRationale:
          'Translates subjective personality impressions into observable, job-related communication behaviors.',
      };
    },
  },
  {
    idPrefix: 'contextual_availability_or_physical',
    pattern:
      /[^\n.!?]*\b(?:extensive travel|overnight travel|lift(?:ing)? \d+|evening shifts|weekend shifts|24\/7 availability)\b[^\n.!?]*[.!?]?/gi,
    biasCategory: 'Proxy Barrier',
    riskLevel: 'LOW',
    evaluate: (matched, roleContext) => {
      const contextCombined =
        `${roleContext.jobTitle} ${roleContext.mainResponsibilities}`.toLowerCase();
      const lowerClause = matched.toLowerCase();

      // Contextual check: do NOT automatically flag if clearly supported by role context
      const travelSupported =
        lowerClause.includes('travel') &&
        /\b(field|sales|regional|site visits|onsite)\b/.test(contextCombined);
      const physicalSupported =
        lowerClause.includes('lift') &&
        /\b(warehouse|inventory|delivery|logistics|stock)\b/.test(
          contextCombined
        );
      const shiftSupported =
        (lowerClause.includes('weekend') || lowerClause.includes('evening')) &&
        /\b(24\/7|hospital|support|retail|shift|reception)\b/.test(
          contextCombined
        );

      if (travelSupported || physicalSupported || shiftSupported) {
        return {
          shouldFlag: false,
          explanation: '',
          uncertaintyNote: '',
          recommendedRewrite: '',
          rewriteRationale: '',
        };
      }

      return {
        shouldFlag: true,
        riskOverride: 'LOW',
        explanation:
          'Schedule or travel conditions are not automatically biased, but rigid availability requirements unrelated to core duties can disproportionately affect applicants with caregiving responsibilities.',
        uncertaintyNote:
          contextCombined.trim().length > 0
            ? 'The provided Role Context does not explicitly indicate why this schedule or physical condition is required; verify operational necessity before keeping it as a knockout rule.'
            : 'Role Context was not provided, so job necessity cannot be confirmed. If genuinely required for operations, state the specific duty clearly.',
        recommendedRewrite:
          'Please confirm whether you are able to meet the core operational schedule required for this position (specify essential hours or travel expectations).',
        rewriteRationale:
          'Clarifies only essential operational requirements while prompting reviewers to verify job necessity.',
      };
    },
  },
];

function trimLeadingNumberingIfNeeded(clause: string, fullText: string, start: number) {
  // Keep original numbering prefix untouched in the source text if we only want the requirement body
  const matchPrefix = clause.match(/^(\s*\d+\.\s+)/);
  if (matchPrefix) {
    const prefixLen = matchPrefix[1].length;
    const adjustedStart = start + prefixLen;
    const adjustedText = fullText.slice(adjustedStart, start + clause.length).trimEnd();
    return {
      startIndex: adjustedStart,
      endIndex: adjustedStart + adjustedText.length,
      flaggedText: adjustedText,
    };
  }
  const leadingWs = clause.length - clause.trimStart().length;
  const trimmed = clause.trim();
  return {
    startIndex: start + leadingWs,
    endIndex: start + leadingWs + trimmed.length,
    flaggedText: trimmed,
  };
}

function buildScoreBreakdown(
  findings: ScreeningFinding[],
  roleContext: RoleContextInput
): ScoreFactor[] {
  const hasRoleContext =
    roleContext.jobTitle.trim().length > 0 ||
    roleContext.mainResponsibilities.trim().length > 0;

  let languageScore = 95;
  let proxyScore = 95;
  let relevanceScore = 95;
  let clarityScore = 92;

  for (const f of findings) {
    const penalty = f.riskLevel === 'HIGH' ? 28 : f.riskLevel === 'MEDIUM' ? 18 : 10;
    if (f.biasCategory === 'Gendered Stereotype') {
      languageScore -= penalty;
      clarityScore -= 8;
    } else if (f.biasCategory === 'Proxy Barrier') {
      proxyScore -= penalty;
      relevanceScore -= 10;
    } else if (f.biasCategory === 'Irrelevant Requirement') {
      languageScore -= 25;
      relevanceScore -= 25;
    } else if (f.biasCategory === 'Unnecessary Qualification') {
      proxyScore -= 14;
      relevanceScore -= 18;
      clarityScore -= 10;
    } else if (f.biasCategory === 'Subjective Evaluation') {
      languageScore -= 15;
      clarityScore -= 28;
    }
  }

  languageScore = Math.max(15, Math.min(100, languageScore));
  proxyScore = Math.max(15, Math.min(100, proxyScore));
  relevanceScore = Math.max(15, Math.min(100, relevanceScore));
  clarityScore = Math.max(15, Math.min(100, clarityScore));

  const hasRelevanceIssue = findings.some(
    (f) =>
      f.biasCategory === 'Irrelevant Requirement' ||
      f.biasCategory === 'Unnecessary Qualification' ||
      f.biasCategory === 'Proxy Barrier'
  );

  let relevanceJustification: string;
  if (hasRoleContext) {
    relevanceJustification = hasRelevanceIssue
      ? `Evaluated against the provided Role Context (${
          roleContext.jobTitle.trim() || 'listed duties'
        }); unaligned or non-essential criteria reduced relevance.`
      : `Criteria align with the provided Role Context (${
          roleContext.jobTitle.trim() || 'listed duties'
        }) without flagged non-essential barriers.`;
  } else {
    relevanceJustification = hasRelevanceIssue
      ? 'Evaluated without optional Role Context; flagged requirements appear unrelated to core skills or lack job-necessity justification.'
      : 'No unaligned requirements were flagged; optional Role Context was not supplied to confirm specialized duty necessity.';
  }

  return [
    {
      key: 'genderedLanguageNeutrality',
      label: 'Gendered Language Neutrality',
      weightPercent: APPROVED_RUBRIC_WEIGHTS.genderedLanguageNeutrality,
      subScore: languageScore,
      justification:
        findings.some(
          (f) =>
            f.biasCategory === 'Gendered Stereotype' ||
            f.biasCategory === 'Irrelevant Requirement'
        )
          ? 'Detected gendered or stereotyped framing that may discourage or exclude qualified applicants.'
          : 'No overtly gendered phrasing or stereotype triggers detected in context.',
    },
    {
      key: 'proxyBarrierAbsence',
      label: 'Proxy Barrier Absence',
      weightPercent: APPROVED_RUBRIC_WEIGHTS.proxyBarrierAbsence,
      subScore: proxyScore,
      justification:
        findings.some(
          (f) =>
            f.biasCategory === 'Proxy Barrier' ||
            f.biasCategory === 'Unnecessary Qualification'
        )
          ? 'Contains career-gap penalties or rigid tenure thresholds that can indirectly skew screening outcomes.'
          : 'No uncontextualized career-gap penalties or indirect proxy barriers detected.',
    },
    {
      key: 'roleRelevanceNecessity',
      label: 'Role Relevance and Necessity',
      weightPercent: APPROVED_RUBRIC_WEIGHTS.roleRelevanceNecessity,
      subScore: relevanceScore,
      justification: relevanceJustification,
    },
    {
      key: 'objectiveCompetencyClarity',
      label: 'Objective Competency Clarity',
      weightPercent: APPROVED_RUBRIC_WEIGHTS.objectiveCompetencyClarity,
      subScore: clarityScore,
      justification:
        findings.some((f) => f.biasCategory === 'Subjective Evaluation')
          ? 'Includes subjective personality or "fit" language instead of measurable, job-related competencies.'
          : 'Criteria primarily reference verifiable, skills-based tasks.',
    },
  ];
}

/**
 * Simulated Screening Criteria Audit Service (Phase 3 Prototype).
 * Designed with clean async boundaries so it can be replaced with a real
 * server-side Google Gemini API call in Phase 4.
 */
export async function analyzeScreeningCriteriaSimulated(
  criteriaText: string,
  roleContext: RoleContextInput
): Promise<ScreeningAuditResult> {
  await new Promise((resolve) => setTimeout(resolve, 850));

  const trimmed = criteriaText.trim();
  const hasAlphabeticWords = /[a-zA-Z]{2,}/.test(trimmed);

  if (!trimmed || !hasAlphabeticWords) {
    return {
      taskType: 'SCREENING_AUDIT',
      processingStatus: 'INSUFFICIENT_INPUT',
      status: 'INSUFFICIENT_INPUT',
      summaryMessage:
        'Please paste readable ATS screening questions, templates, or evaluation criteria (containing text rather than symbols or numbers alone).',
      model: 'simulated-prototype',
      roleContextUsed: false,
      inclusivityScore: 0,
      scoreDisclaimer: '',
      scoreBreakdown: [],
      findings: [],
      suggestedRevisedCriteria: criteriaText,
      originalCriteriaSnapshot: criteriaText,
      validationSummary: {
        rawModelFindings: 0,
        validatedFindings: 0,
        excludedNotFound: 0,
        excludedAmbiguousRepeated: 0,
        excludedDuplicate: 0,
        excludedOverlapping: 0,
      },
    };
  }

  const findings: ScreeningFinding[] = [];
  const usedRanges: Array<{ start: number; end: number }> = [];

  for (const rule of CONTEXTUAL_RULES) {
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags);
    let match: RegExpExecArray | null;

    while ((match = regex.exec(criteriaText)) !== null) {
      const rawClause = match[0];
      const rawStart = match.index;
      const span = trimLeadingNumberingIfNeeded(rawClause, criteriaText, rawStart);

      if (!span.flaggedText) continue;

      const overlaps = usedRanges.some(
        (r) => span.startIndex < r.end && span.endIndex > r.start
      );
      if (overlaps) continue;

      const evaluation = rule.evaluate(span.flaggedText, roleContext);
      if (!evaluation.shouldFlag) continue;

      usedRanges.push({ start: span.startIndex, end: span.endIndex });
      findings.push({
        id: `${rule.idPrefix}_${findings.length + 1}`,
        flaggedText: span.flaggedText,
        startIndex: span.startIndex,
        endIndex: span.endIndex,
        biasCategory:
          rule.idPrefix === 'stereotype_or_subjective' &&
          /\b(commanding|aggressive|dominant|manpower|nurturing|maternal)\b/i.test(
            span.flaggedText
          )
            ? 'Gendered Stereotype'
            : rule.biasCategory,
        riskLevel: evaluation.riskOverride ?? rule.riskLevel,
        explanation: evaluation.explanation,
        uncertaintyNote: evaluation.uncertaintyNote,
        recommendedRewrite: evaluation.recommendedRewrite,
        rewriteRationale: evaluation.rewriteRationale,
      });
    }
  }

  findings.sort((a, b) => a.startIndex - b.startIndex);

  const scoreBreakdown = buildScoreBreakdown(findings, roleContext);
  const inclusivityScore = calculateWeightedInclusivityScore(scoreBreakdown);
  const roleContextUsed =
    roleContext.jobTitle.trim().length > 0 ||
    roleContext.mainResponsibilities.trim().length > 0;

  if (findings.length === 0) {
    return {
      taskType: 'SCREENING_AUDIT',
      processingStatus: 'COMPLETED',
      status: 'NO_FINDINGS',
      summaryMessage:
        'Simulated audit completed with no flagged gender-bias or proxy-barrier findings. Continue reviewing criteria with human judgment before finalizing.',
      model: 'simulated-prototype',
      roleContextUsed,
      inclusivityScore,
      scoreDisclaimer: '',
      scoreBreakdown,
      findings: [],
      suggestedRevisedCriteria: criteriaText,
      originalCriteriaSnapshot: criteriaText,
      validationSummary: {
        rawModelFindings: 0,
        validatedFindings: 0,
        excludedNotFound: 0,
        excludedAmbiguousRepeated: 0,
        excludedDuplicate: 0,
        excludedOverlapping: 0,
      },
    };
  }

  const suggestedRevisedCriteria = buildInitialRevisedCriteria(
    criteriaText,
    findings
  );

  return {
    taskType: 'SCREENING_AUDIT',
    processingStatus: 'COMPLETED',
    status: 'COMPLETED',
    summaryMessage: `Simulated audit identified ${findings.length} screening item${
      findings.length === 1 ? '' : 's'
    } for human review${
      roleContextUsed
        ? ` using your Role Context (${roleContext.jobTitle.trim() || 'job responsibilities'})`
        : ''
    }. Objective job-related criteria were preserved untouched.`,
    model: 'simulated-prototype',
    roleContextUsed,
    inclusivityScore,
    scoreDisclaimer: '',
    scoreBreakdown,
    findings,
    suggestedRevisedCriteria,
    originalCriteriaSnapshot: criteriaText,
    validationSummary: {
      rawModelFindings: findings.length,
      validatedFindings: findings.length,
      excludedNotFound: 0,
      excludedAmbiguousRepeated: 0,
      excludedDuplicate: 0,
      excludedOverlapping: 0,
    },
  };
}
