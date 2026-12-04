export type BiasCategory =
  | 'Gendered Stereotype'
  | 'Proxy Barrier'
  | 'Irrelevant Requirement'
  | 'Subjective Evaluation'
  | 'Unnecessary Qualification';

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type ScoreFactorKey =
  | 'genderedLanguageNeutrality'
  | 'proxyBarrierAbsence'
  | 'roleRelevanceNecessity'
  | 'objectiveCompetencyClarity';

export interface ScoreFactor {
  key: ScoreFactorKey;
  label: string;
  weightPercent: number;
  subScore: number;
  justification: string;
}

export interface ScreeningFinding {
  id: string;
  flaggedText: string;
  startIndex: number;
  endIndex: number;
  biasCategory: BiasCategory;
  riskLevel: RiskLevel;
  explanation: string;
  uncertaintyNote: string;
  recommendedRewrite: string;
  rewriteRationale: string;
}

export interface RoleContextInput {
  jobTitle: string;
  mainResponsibilities: string;
}

export type AuditProcessingStatus =
  | 'COMPLETED'
  | 'OUT_OF_SCOPE'
  | 'INSUFFICIENT_INPUT';

export type AuditStatus =
  | 'COMPLETED'
  | 'NO_FINDINGS'
  | 'OUT_OF_SCOPE'
  | 'INSUFFICIENT_INPUT';

export interface AuditValidationSummary {
  rawModelFindings: number;
  validatedFindings: number;
  excludedNotFound: number;
  excludedAmbiguousRepeated: number;
  excludedDuplicate: number;
  excludedOverlapping: number;
}

export interface ScreeningAuditResult {
  taskType: 'SCREENING_AUDIT';
  processingStatus: AuditProcessingStatus;
  status: AuditStatus;
  summaryMessage: string;
  model: string;
  roleContextUsed: boolean;
  inclusivityScore: number;
  scoreDisclaimer: string;
  scoreBreakdown: ScoreFactor[];
  findings: ScreeningFinding[];
  suggestedRevisedCriteria: string;
  originalCriteriaSnapshot: string;
  validationSummary: AuditValidationSummary;
}
