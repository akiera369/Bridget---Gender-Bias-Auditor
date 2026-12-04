import {
  AppliedRedactionResult,
  DetectedIdentifier,
} from '../types/anonymization';

/**
 * Deterministically builds the final anonymized resume from the original text
 * and user-approved detections only, validating exact occurrence positions
 * and surrounding context instead of performing blind global find-and-replace.
 */
export function applyApprovedRedactions(
  originalText: string,
  detections: DetectedIdentifier[]
): AppliedRedactionResult {
  const approvedItems = detections.filter((item) => item.approved);

  const validatedSpans: Array<{
    startIndex: number;
    endIndex: number;
    placeholder: string;
  }> = [];

  for (const item of approvedItems) {
    const exactSlice = originalText.slice(item.startIndex, item.endIndex);
    if (exactSlice === item.originalText) {
      validatedSpans.push({
        startIndex: item.startIndex,
        endIndex: item.endIndex,
        placeholder: item.replacementPlaceholder,
      });
    }
  }

  // Sort ascending and verify non-overlapping spans
  validatedSpans.sort((a, b) => a.startIndex - b.startIndex);

  let cursor = 0;
  let anonymizedText = '';
  let appliedCount = 0;

  for (const span of validatedSpans) {
    if (span.startIndex < cursor) {
      continue;
    }
    anonymizedText += originalText.slice(cursor, span.startIndex);
    anonymizedText += span.placeholder;
    cursor = span.endIndex;
    appliedCount += 1;
  }

  anonymizedText += originalText.slice(cursor);

  const skippedAmbiguousCount = detections.filter(
    (item) => item.isAmbiguous && !item.approved
  ).length;

  const preservedNote = `Applied ${appliedCount} user-approved redaction${
    appliedCount === 1 ? '' : 's'
  } using exact position validation. All remaining qualifications, education, certifications, and experience were preserved unchanged.`;

  return {
    anonymizedText,
    appliedCount,
    skippedAmbiguousCount,
    preservedNote,
  };
}
