import {
  CATEGORY_METADATA,
  ConfidenceLevel,
  DetectedIdentifier,
  IdentifierCategory,
  ResumeDetectionResponse,
} from '../types/anonymization';

export const FICTIONAL_SAMPLE_RESUME = `Ms. Clara Jordan
clara.jordan@example-mail.test | (555) 014-8920 | Metro Manila

PROFESSIONAL SUMMARY
Detail-oriented Operations & QA Analyst with 6 years of experience in SQL reporting, process mapping, and software quality assurance. She led cross-functional workflow audits and mentored four junior analysts.

EXPERIENCE
Senior Operations Analyst — Jordan River Logistics (2022–Present)
- Built automated regression checks in Python and SQL, reducing manual audit turnaround by 32%.
- She coordinated weekly SLA reviews across engineering and customer operations teams.

Quality Assurance Associate — Northstar Freight Systems (2019–2022)
- Documented test plans, defect triage rubrics, and release readiness checklists.

EDUCATION & CERTIFICATIONS
- B.S. in Information Systems, Westbridge University (2019)
- Certified Software Quality Analyst (CSQA)`;

function buildContextSnippet(text: string, start: number, end: number): string {
  const padding = 28;
  const snippetStart = Math.max(0, start - padding);
  const snippetEnd = Math.min(text.length, end + padding);
  const prefix = snippetStart > 0 ? '...' : '';
  const suffix = snippetEnd < text.length ? '...' : '';
  return `${prefix}${text.slice(snippetStart, snippetEnd).replace(/\n+/g, ' ')}${suffix}`;
}

function pushDetection(
  detections: DetectedIdentifier[],
  seenRanges: Set<string>,
  params: {
    text: string;
    startIndex: number;
    endIndex: number;
    category: IdentifierCategory;
    confidence: ConfidenceLevel;
    rationale: string;
    isAmbiguous?: boolean;
    approvedByDefault?: boolean;
  }
) {
  const {
    text,
    startIndex,
    endIndex,
    category,
    confidence,
    rationale,
    isAmbiguous = false,
    approvedByDefault = true,
  } = params;

  const rangeKey = `${startIndex}:${endIndex}:${category}`;
  if (seenRanges.has(rangeKey) || startIndex < 0 || endIndex <= startIndex) {
    return;
  }

  // Prevent overlapping spans from conflicting detectors
  for (const existing of detections) {
    const overlaps =
      startIndex < existing.endIndex && endIndex > existing.startIndex;
    if (overlaps) return;
  }

  seenRanges.add(rangeKey);
  detections.push({
    id: `det_${detections.length + 1}_${startIndex}`,
    originalText: text.slice(startIndex, endIndex),
    category,
    replacementPlaceholder: CATEGORY_METADATA[category].placeholder,
    startIndex,
    endIndex,
    contextSnippet: buildContextSnippet(text, startIndex, endIndex),
    confidence,
    rationale,
    isAmbiguous,
    approved: isAmbiguous ? false : approvedByDefault,
  });
}

/**
 * Simulated Resume Identifier Detection (Phase 3 Prototype).
 * Structured with the same async input/output boundary planned for the Phase 4
 * backend Gemini integration so it can be swapped cleanly later.
 */
export async function detectResumeIdentifiersSimulated(
  resumeText: string,
  selectedCategories: IdentifierCategory[]
): Promise<ResumeDetectionResponse> {
  // Simulate brief async processing latency for UI state prototyping
  await new Promise((resolve) => setTimeout(resolve, 750));

  const selected = new Set<IdentifierCategory>(selectedCategories);
  const detections: DetectedIdentifier[] = [];
  const seenRanges = new Set<string>();

  // 1. HONORIFIC detection (detect before NAME so "Ms." and "Clara Jordan" stay distinct)
  if (selected.has('HONORIFIC')) {
    const honorificRegex = /\b(Mr|Mrs|Ms|Miss|Mx|Dr)\.(?=\s+[A-Z])/g;
    let match: RegExpExecArray | null;
    while ((match = honorificRegex.exec(resumeText)) !== null) {
      pushDetection(detections, seenRanges, {
        text: resumeText,
        startIndex: match.index,
        endIndex: match.index + match[0].length,
        category: 'HONORIFIC',
        confidence: 'HIGH',
        rationale:
          'Explicit honorific prefix preceding a capitalized name in the resume.',
      });
    }
  }

  // 2. NAME detection (header name + context-checked subsequent token matches)
  const NON_NAME_HEADER_TERMS = new Set([
    'professional',
    'summary',
    'experience',
    'education',
    'certifications',
    'skills',
    'technical',
    'objective',
    'profile',
    'automated',
    'testing',
    'engineer',
    'developer',
    'analyst',
    'manager',
    'coordinator',
    'specialist',
    'associate',
    'systems',
    'services',
    'operations',
    'software',
    'quality',
    'assurance',
  ]);

  const detectedNameTokens: string[] = [];
  if (selected.has('NAME')) {
    const lines = resumeText.split('\n');
    let offset = 0;

    for (let i = 0; i < Math.min(lines.length, 4); i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (trimmed.length > 0 && !trimmed.includes(':')) {
        // Match a header-style candidate name at the start of the line
        // (with optional honorific prefix or trailing separator like "|")
        const nameMatch = line.match(
          /^\s*(?:(?:Mr|Mrs|Ms|Miss|Mx|Dr)\.\s+)?([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})(?=\s*(?:$|[|•—,-]))/
        );
        if (nameMatch && nameMatch[1]) {
          const fullName = nameMatch[1];
          const tokens = fullName.split(/\s+/);
          const containsNonNameTerm = tokens.some((t) =>
            NON_NAME_HEADER_TERMS.has(t.toLowerCase())
          );

          if (!containsNonNameTerm) {
            const localStart = line.indexOf(fullName);
            const startIndex = offset + localStart;
            const endIndex = startIndex + fullName.length;
            pushDetection(detections, seenRanges, {
              text: resumeText,
              startIndex,
              endIndex,
              category: 'NAME',
              confidence: 'HIGH',
              rationale:
                'Candidate name detected in the resume header block.',
            });
            detectedNameTokens.push(...tokens);
            break;
          }
        }
      }
      offset += line.length + 1;
    }

    // Check subsequent occurrences of name tokens elsewhere in the document.
    // Flag as ambiguous (LOW confidence, unapproved by default) so employers,
    // cities, or tools matching a candidate's name are never blindly replaced.
    const uniqueTokens = Array.from(new Set(detectedNameTokens)).filter(
      (token) => token.length >= 3
    );

    for (const token of uniqueTokens) {
      const tokenRegex = new RegExp(`\\b${token}\\b`, 'g');
      let tokenMatch: RegExpExecArray | null;
      while ((tokenMatch = tokenRegex.exec(resumeText)) !== null) {
        const start = tokenMatch.index;
        const end = start + token.length;

        // Skip if inside an email/contact string or already covered by header full name
        const charBefore = start > 0 ? resumeText[start - 1] : '';
        const charAfter = end < resumeText.length ? resumeText[end] : '';
        if (charBefore === '.' || charAfter === '.' || charAfter === '@') {
          continue;
        }

        const alreadyCovered = detections.some(
          (d) => start >= d.startIndex && end <= d.endIndex
        );
        if (alreadyCovered) continue;

        pushDetection(detections, seenRanges, {
          text: resumeText,
          startIndex: start,
          endIndex: end,
          category: 'NAME',
          confidence: 'LOW',
          isAmbiguous: true,
          approvedByDefault: false,
          rationale:
            'Repeated match outside the header. Context may indicate an employer, place, or non-personal term—review manually before redacting.',
        });
      }
    }
  }

  // 3. GENDERED_PRONOUN detection (each occurrence tracked by exact index)
  if (selected.has('GENDERED_PRONOUN')) {
    const pronounRegex = /\b(he|him|his|himself|she|her|hers|herself)\b/gi;
    let match: RegExpExecArray | null;
    while ((match = pronounRegex.exec(resumeText)) !== null) {
      pushDetection(detections, seenRanges, {
        text: resumeText,
        startIndex: match.index,
        endIndex: match.index + match[0].length,
        category: 'GENDERED_PRONOUN',
        confidence: 'HIGH',
        rationale:
          'Third-person gendered pronoun occurrence identified at this specific position.',
      });
    }
  }

  // 4. CONTACT_INFO detection (optional privacy enhancement)
  if (selected.has('CONTACT_INFO')) {
    const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
    let match: RegExpExecArray | null;
    while ((match = emailRegex.exec(resumeText)) !== null) {
      pushDetection(detections, seenRanges, {
        text: resumeText,
        startIndex: match.index,
        endIndex: match.index + match[0].length,
        category: 'CONTACT_INFO',
        confidence: 'HIGH',
        rationale: 'Email address detected under optional privacy protection.',
      });
    }

    const phoneRegex = /(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;
    while ((match = phoneRegex.exec(resumeText)) !== null) {
      pushDetection(detections, seenRanges, {
        text: resumeText,
        startIndex: match.index,
        endIndex: match.index + match[0].length,
        category: 'CONTACT_INFO',
        confidence: 'HIGH',
        rationale: 'Telephone number detected under optional privacy protection.',
      });
    }

    const urlRegex = /\bhttps?:\/\/[^\s|]+|\blinkedin\.com\/in\/[^\s|]+/gi;
    while ((match = urlRegex.exec(resumeText)) !== null) {
      pushDetection(detections, seenRanges, {
        text: resumeText,
        startIndex: match.index,
        endIndex: match.index + match[0].length,
        category: 'CONTACT_INFO',
        confidence: 'MEDIUM',
        rationale: 'Personal profile URL detected under optional privacy protection.',
      });
    }

    // Check common header contact location suffix on lines containing email or phone
    const lines = resumeText.split('\n');
    let lineOffset = 0;
    for (let i = 0; i < Math.min(lines.length, 4); i++) {
      const line = lines[i];
      if (line.includes('@') && line.includes('|')) {
        const segments = line.split('|');
        const lastSegment = segments[segments.length - 1];
        const trimmedLocation = lastSegment.trim();
        if (
          trimmedLocation.length > 0 &&
          !trimmedLocation.includes('@') &&
          !/\d{3}[\s.-]\d{4}/.test(trimmedLocation)
        ) {
          const locIndex = line.lastIndexOf(trimmedLocation);
          pushDetection(detections, seenRanges, {
            text: resumeText,
            startIndex: lineOffset + locIndex,
            endIndex: lineOffset + locIndex + trimmedLocation.length,
            category: 'CONTACT_INFO',
            confidence: 'MEDIUM',
            rationale:
              'Location entry in contact header detected under optional privacy protection.',
          });
        }
      }
      lineOffset += line.length + 1;
    }
  }

  detections.sort((a, b) => a.startIndex - b.startIndex);

  const summaryMessage =
    detections.length > 0
      ? `Simulated scan found ${detections.length} potential identifier${
          detections.length === 1 ? '' : 's'
        } across your selected categories. Review and approve items before generating the anonymized resume.`
      : 'Simulated scan found no matching identifiers for the selected categories.';

  return {
    taskType: 'RESUME_ANONYMIZATION',
    processingStatus: 'COMPLETED',
    generalFeedback: summaryMessage,
    model: 'simulated-prototype',
    detectedIdentifiers: detections,
    preservedContentSummary:
      'Qualifications, skills, certifications, and work history preserved.',
    summaryMessage,
    validationSummary: {
      rawModelDetections: detections.length,
      validatedDetections: detections.length,
      ambiguousReviewRequired: detections.filter((d) => d.isAmbiguous).length,
      excludedNotFound: 0,
      excludedUnselectedCategory: 0,
      excludedAmbiguousRepeated: 0,
      excludedDuplicate: 0,
      excludedOverlapping: 0,
    },
  };
}
