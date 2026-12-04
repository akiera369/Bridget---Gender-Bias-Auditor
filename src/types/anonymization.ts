export type IdentifierCategory =
  | 'NAME'
  | 'HONORIFIC'
  | 'GENDERED_PRONOUN'
  | 'CONTACT_INFO';

export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export type ReplacementPlaceholder =
  | '[CANDIDATE_NAME]'
  | '[HONORIFIC]'
  | '[PRONOUN]'
  | '[CONTACT_INFO]';

export type AnonymizationProcessingStatus =
  | 'COMPLETED'
  | 'OUT_OF_SCOPE'
  | 'INSUFFICIENT_INPUT';

export const CATEGORY_METADATA: Record<
  IdentifierCategory,
  {
    label: string;
    placeholder: ReplacementPlaceholder;
    description: string;
    group: 'core' | 'privacy';
  }
> = {
  NAME: {
    label: 'NAME',
    placeholder: '[CANDIDATE_NAME]',
    description: 'Candidate full names, first names, or surnames.',
    group: 'core',
  },
  HONORIFIC: {
    label: 'HONORIFIC',
    placeholder: '[HONORIFIC]',
    description: 'Gendered titles or prefixes (e.g., Mr., Ms., Mrs., Mx., Dr.).',
    group: 'core',
  },
  GENDERED_PRONOUN: {
    label: 'GENDERED_PRONOUN',
    placeholder: '[PRONOUN]',
    description: 'Third-person gendered pronouns (e.g., he, him, his, she, her, hers).',
    group: 'core',
  },
  CONTACT_INFO: {
    label: 'CONTACT_INFO',
    placeholder: '[CONTACT_INFO]',
    description:
      'Optional privacy enhancement: email addresses, phone numbers, street locations, or profile URLs.',
    group: 'privacy',
  },
};

export interface DetectedIdentifier {
  id: string;
  originalText: string;
  category: IdentifierCategory;
  replacementPlaceholder: ReplacementPlaceholder;
  startIndex: number;
  endIndex: number;
  contextSnippet: string;
  confidence: ConfidenceLevel;
  rationale: string;
  isAmbiguous: boolean;
  approved: boolean;
}

export interface AnonymizationValidationSummary {
  rawModelDetections: number;
  validatedDetections: number;
  ambiguousReviewRequired: number;
  excludedNotFound: number;
  excludedUnselectedCategory: number;
  excludedAmbiguousRepeated: number;
  excludedDuplicate: number;
  excludedOverlapping: number;
}

export interface ResumeDetectionResponse {
  taskType: 'RESUME_ANONYMIZATION';
  processingStatus: AnonymizationProcessingStatus;
  generalFeedback: string;
  model: string;
  detectedIdentifiers: DetectedIdentifier[];
  preservedContentSummary: string;
  summaryMessage: string;
  validationSummary: AnonymizationValidationSummary;
}

export interface AppliedRedactionResult {
  anonymizedText: string;
  appliedCount: number;
  skippedAmbiguousCount: number;
  preservedNote: string;
}
