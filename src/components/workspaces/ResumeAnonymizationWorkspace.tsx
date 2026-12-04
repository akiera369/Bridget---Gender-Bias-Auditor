import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Eraser,
  FileText,
  Info,
  Loader2,
  RotateCcw,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { FICTIONAL_SAMPLE_RESUME } from '../../constants/fictionalSamples';
import {
  analyzeResumeWithApi,
  BridgetClientApiError,
} from '../../services/bridgetApi';
import {
  AppliedRedactionResult,
  CATEGORY_METADATA,
  DetectedIdentifier,
  IdentifierCategory,
  ResumeDetectionResponse,
} from '../../types/anonymization';
import { WorkspaceView } from '../../types/navigation';
import { applyApprovedRedactions } from '../../utils/resumeRedaction';

interface ResumeAnonymizationWorkspaceProps {
  onNavigate: (view: WorkspaceView) => void;
}

const DEFAULT_CATEGORIES: IdentifierCategory[] = [
  'NAME',
  'HONORIFIC',
  'GENDERED_PRONOUN',
];

const ALL_CATEGORIES: IdentifierCategory[] = [
  'NAME',
  'HONORIFIC',
  'GENDERED_PRONOUN',
  'CONTACT_INFO',
];

function isAsciiWordChar(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}

function renderHighlightedSnippet(snippet: string, target: string) {
  if (!target) {
    return <span>{snippet}</span>;
  }

  const checkLeftBoundary = isAsciiWordChar(target[0]);
  const checkRightBoundary = isAsciiWordChar(target[target.length - 1]);
  const matches: number[] = [];

  let searchFrom = 0;
  while (searchFrom <= snippet.length - target.length) {
    const idx = snippet.indexOf(target, searchFrom);
    if (idx === -1) break;

    const end = idx + target.length;
    const leftOk =
      !checkLeftBoundary || idx === 0 || !isAsciiWordChar(snippet[idx - 1]);
    const rightOk =
      !checkRightBoundary ||
      end === snippet.length ||
      !isAsciiWordChar(snippet[end]);

    if (leftOk && rightOk) {
      matches.push(idx);
    }

    searchFrom = idx + 1;
  }

  if (matches.length === 0) {
    return <span>{snippet}</span>;
  }

  let index = matches[0];
  if (matches.length > 1) {
    const hasLeftEllipsis = snippet.startsWith('...');
    const hasRightEllipsis = snippet.endsWith('...');
    const expectedStart = hasLeftEllipsis
      ? hasRightEllipsis
        ? (snippet.length - target.length) / 2
        : 31
      : hasRightEllipsis
        ? Math.max(0, snippet.length - 31 - target.length)
        : (snippet.length - target.length) / 2;

    index = matches.reduce((best, candidate) =>
      Math.abs(candidate - expectedStart) < Math.abs(best - expectedStart)
        ? candidate
        : best
    );
  }

  const before = snippet.slice(0, index);
  const match = snippet.slice(index, index + target.length);
  const after = snippet.slice(index + target.length);
  return (
    <span>
      {before}
      <mark className="bg-[#D5CEEC] text-[#2E2C39] font-semibold px-1 rounded">
        {match}
      </mark>
      {after}
    </span>
  );
}

export function ResumeAnonymizationWorkspace({
  onNavigate,
}: ResumeAnonymizationWorkspaceProps) {
  const [resumeText, setResumeText] = useState('');
  const [selectedCategories, setSelectedCategories] =
    useState<IdentifierCategory[]>(DEFAULT_CATEGORIES);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisResponse, setAnalysisResponse] =
    useState<ResumeDetectionResponse | null>(null);
  const [detections, setDetections] = useState<DetectedIdentifier[]>([]);
  const [apiError, setApiError] = useState<{
    message: string;
    retryable: boolean;
  } | null>(null);
  const [redactionResult, setRedactionResult] =
    useState<AppliedRedactionResult | null>(null);
  const [isPreviewStale, setIsPreviewStale] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const trimmedLength = resumeText.trim().length;
  const isEmptyInput = trimmedLength === 0;
  const noCategoriesSelected = selectedCategories.length === 0;

  const approvedCount = useMemo(
    () => detections.filter((item) => item.approved).length,
    [detections]
  );

  const uncertainCount = useMemo(
    () =>
      detections.filter(
        (item) => item.isAmbiguous || item.confidence === 'LOW'
      ).length,
    [detections]
  );

  const cancelInFlightRequest = () => {
    requestIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
  };

  const resetAnalysisOutputs = () => {
    setAnalysisResponse(null);
    setDetections([]);
    setApiError(null);
    setRedactionResult(null);
    setIsPreviewStale(false);
    setCopied(false);
    setCopyError(null);
  };

  const handleToggleCategory = (category: IdentifierCategory) => {
    setSelectedCategories((prev) =>
      prev.includes(category)
        ? prev.filter((item) => item !== category)
        : [...prev, category]
    );
    if (analysisResponse || apiError) {
      resetAnalysisOutputs();
    }
  };

  const handleTextChange = (nextText: string) => {
    setResumeText(nextText);
    if (analysisResponse || apiError || redactionResult) {
      resetAnalysisOutputs();
    }
  };

  const handleLoadSample = () => {
    cancelInFlightRequest();
    setIsAnalyzing(false);
    setResumeText(FICTIONAL_SAMPLE_RESUME);
    resetAnalysisOutputs();
  };

  const handleClearText = () => {
    cancelInFlightRequest();
    setIsAnalyzing(false);
    setResumeText('');
    resetAnalysisOutputs();
  };

  const handleAnalyzeResume = async () => {
    if (isEmptyInput || noCategoriesSelected || isAnalyzing) return;

    cancelInFlightRequest();
    const currentRequestId = requestIdRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsAnalyzing(true);
    resetAnalysisOutputs();

    try {
      const response = await analyzeResumeWithApi({
        text: resumeText,
        selectedCategories,
        signal: controller.signal,
      });

      if (currentRequestId !== requestIdRef.current) return;

      // Preserve exact backend indices and ensure every detection starts unapproved.
      const unapprovedDetections = response.detectedIdentifiers.map((item) => ({
        ...item,
        approved: false,
      }));

      setAnalysisResponse(response);
      setDetections(unapprovedDetections);
    } catch (error) {
      if (currentRequestId !== requestIdRef.current) return;
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (
        typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        (error as { name?: unknown }).name === 'AbortError'
      ) {
        return;
      }

      if (error instanceof BridgetClientApiError) {
        setApiError({
          message: error.message,
          retryable: error.retryable,
        });
      } else {
        setApiError({
          message:
            'An unexpected error occurred while analyzing the resume. Your text has been preserved—please try again.',
          retryable: true,
        });
      }
    } finally {
      if (currentRequestId === requestIdRef.current) {
        setIsAnalyzing(false);
        abortControllerRef.current = null;
      }
    }
  };

  const handleToggleDetection = (id: string) => {
    setDetections((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, approved: !item.approved } : item
      )
    );
    if (redactionResult) {
      setIsPreviewStale(true);
    }
    setCopied(false);
  };

  const handleSelectAllDetections = () => {
    setDetections((prev) => prev.map((item) => ({ ...item, approved: true })));
    if (redactionResult) {
      setIsPreviewStale(true);
    }
    setCopied(false);
  };

  const handleDeselectAllDetections = () => {
    setDetections((prev) => prev.map((item) => ({ ...item, approved: false })));
    if (redactionResult) {
      setIsPreviewStale(true);
    }
    setCopied(false);
  };

  const handleGenerateAnonymizedResume = () => {
    if (approvedCount === 0) return;
    const result = applyApprovedRedactions(resumeText, detections);
    setRedactionResult(result);
    setIsPreviewStale(false);
    setCopied(false);
    setCopyError(null);
  };

  const handleCopyResult = async () => {
    if (!redactionResult) return;
    setCopyError(null);
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(redactionResult.anonymizedText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
      setCopyError(
        'Clipboard access is unavailable in this browser context. Select the anonymized output below and copy it manually.'
      );
    }
  };

  const handleStartNewReview = () => {
    cancelInFlightRequest();
    setIsAnalyzing(false);
    setResumeText('');
    setSelectedCategories(DEFAULT_CATEGORIES);
    resetAnalysisOutputs();
  };

  const hasCompletedResponse =
    !isAnalyzing &&
    analysisResponse !== null &&
    analysisResponse.processingStatus === 'COMPLETED';

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      {/* Back navigation */}
      <div>
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="inline-flex items-center gap-2 text-sm font-medium text-[#2E2C39]/80 hover:text-[#2E2C39] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39] rounded-md px-1 py-1 -ml-1"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Dashboard</span>
        </button>
      </div>

      {/* 1. Page Introduction */}
      <section className="bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 sm:p-7 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-[#D5CEEC] flex items-center justify-center shrink-0 mt-0.5">
              <UserCheck className="w-5 h-5 text-[#2E2C39]" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#2E2C39]">
                Resume Anonymization
              </h1>
              <p className="text-sm sm:text-base text-[#2E2C39]/85 max-w-3xl leading-relaxed">
                Identify and redact selected personal identifiers from candidate
                resumes to help reduce the influence of names, honorifics, and
                gendered pronouns during initial resume review—while preserving
                qualifications, skills, certifications, and work experience.
              </p>
            </div>
          </div>
        </div>

        <div className="bg-[#EFEFF4] border border-[#D5CEEC] rounded-xl px-4 py-3 flex items-start gap-3 text-sm text-[#2E2C39]/85">
          <Info className="w-4 h-4 text-[#2E2C39] shrink-0 mt-0.5" aria-hidden="true" />
          <p>
            <span className="font-semibold text-[#2E2C39]">
              Human-in-the-loop &amp; scope limits:
            </span>{' '}
            Detection scans only your selected identifier categories—never
            inferring applicant gender or scoring candidates—and submitted text
            is not stored in a Bridget database. AI detections may be incomplete
            or require adjustment, and nothing is redacted unless you approve it.
          </p>
        </div>
      </section>

      {/* Main Two-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: 2. Resume Input + 3. Identifier Categories + 4. Analyze */}
        <section
          aria-labelledby="resume-input-heading"
          className="lg:col-span-5 bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 space-y-6"
        >
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="resume-input-heading"
                className="font-display text-lg font-semibold text-[#2E2C39]"
              >
                1. Paste Resume Text
              </h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleLoadSample}
                  disabled={isAnalyzing}
                  className="text-xs font-medium text-[#2E2C39] bg-[#EFEFF4] hover:bg-[#D5CEEC] border border-[#D5CEEC] px-2.5 py-1.5 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
                >
                  Load Fictional Sample
                </button>
                <button
                  type="button"
                  onClick={handleClearText}
                  disabled={resumeText.length === 0 || isAnalyzing}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#2E2C39]/80 hover:text-[#2E2C39] px-2.5 py-1.5 rounded-lg hover:bg-[#EFEFF4] transition-colors whitespace-nowrap disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
                >
                  <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Clear Text</span>
                </button>
              </div>
            </div>

            <p className="text-sm text-[#2E2C39]/75">
              Paste a plain-text candidate resume below. Only identifiers you
              review and approve will be redacted.
            </p>

            <label htmlFor="resume-textarea" className="sr-only">
              Candidate resume plain text
            </label>
            <textarea
              id="resume-textarea"
              value={resumeText}
              onChange={(e) => handleTextChange(e.target.value)}
              readOnly={isAnalyzing}
              rows={11}
              placeholder={`Example format (fictional):\nMx. Taylor Morgan\ntaylor.morgan@example-mail.test\n\nSummary: Project coordinator with 4 years of logistics scheduling experience. They managed vendor compliance and onboarding checklists...`}
              className="w-full rounded-xl border border-[#D5CEEC] bg-[#FFFFFF] px-4 py-3 text-sm leading-relaxed text-[#2E2C39] placeholder:text-[#2E2C39]/45 focus:outline-none focus:border-[#AFA3D6] focus:ring-2 focus:ring-[#AFA3D6]/60 resize-y"
            />

            <div className="flex items-center justify-between text-xs text-[#2E2C39]/70 tabular-nums">
              <span>Plain text input · Qualifications preserved</span>
              <span>{resumeText.length.toLocaleString()} characters</span>
            </div>
          </div>

          {/* 3. Identifier Categories */}
          <div className="pt-4 border-t border-[#EFEFF4] space-y-4">
            <div>
              <h3 className="font-display text-base font-semibold text-[#2E2C39]">
                2. Select Identifier Categories
              </h3>
              <p className="text-xs text-[#2E2C39]/75 mt-0.5">
                Choose which identifier types to scan for before running detection.
              </p>
            </div>

            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-[#2E2C39]/80">
                Core Gender-Bias Categories
              </p>
              {ALL_CATEGORIES.filter(
                (cat) => CATEGORY_METADATA[cat].group === 'core'
              ).map((cat) => {
                const meta = CATEGORY_METADATA[cat];
                const checked = selectedCategories.includes(cat);
                return (
                  <label
                    key={cat}
                    className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-[#D5CEEC]/35 border-[#AFA3D6]'
                        : 'bg-[#FFFFFF] border-[#D5CEEC] hover:bg-[#EFEFF4]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isAnalyzing}
                      onChange={() => handleToggleCategory(cat)}
                      className="mt-0.5 h-4 w-4 rounded border-[#2E2C39]/40 accent-[#2E2C39] cursor-pointer"
                    />
                    <div className="text-sm leading-snug">
                      <span className="font-semibold text-[#2E2C39]">
                        {meta.label}
                      </span>
                      <span className="mx-1.5 text-[#2E2C39]/40" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-xs font-mono text-[#2E2C39]/75">
                        {meta.placeholder}
                      </span>
                      <p className="text-xs text-[#2E2C39]/75 mt-0.5">
                        {meta.description}
                      </p>
                    </div>
                  </label>
                );
              })}

              <p className="text-xs font-semibold text-[#2E2C39]/80 pt-1">
                Optional Privacy Enhancement
              </p>
              {ALL_CATEGORIES.filter(
                (cat) => CATEGORY_METADATA[cat].group === 'privacy'
              ).map((cat) => {
                const meta = CATEGORY_METADATA[cat];
                const checked = selectedCategories.includes(cat);
                return (
                  <label
                    key={cat}
                    className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-[#D5CEEC]/35 border-[#AFA3D6]'
                        : 'bg-[#FFFFFF] border-[#D5CEEC] hover:bg-[#EFEFF4]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={isAnalyzing}
                      onChange={() => handleToggleCategory(cat)}
                      className="mt-0.5 h-4 w-4 rounded border-[#2E2C39]/40 accent-[#2E2C39] cursor-pointer"
                    />
                    <div className="text-sm leading-snug">
                      <span className="font-semibold text-[#2E2C39]">
                        {meta.label}
                      </span>
                      <span className="mx-1.5 text-[#2E2C39]/40" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-xs font-mono text-[#2E2C39]/75">
                        {meta.placeholder}
                      </span>
                      <p className="text-xs text-[#2E2C39]/75 mt-0.5">
                        {meta.description}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>

            {/* No category selected state */}
            {noCategoriesSelected && (
              <div
                role="alert"
                className="bg-[#D5CEEC]/50 border border-[#AFA3D6] rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[#2E2C39]"
              >
                <AlertTriangle
                  className="w-4 h-4 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>
                  Select at least one identifier category above to enable resume
                  analysis.
                </span>
              </div>
            )}

            {/* 4. Analyze Action */}
            <button
              type="button"
              onClick={handleAnalyzeResume}
              disabled={isEmptyInput || noCategoriesSelected || isAnalyzing}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#2E2C39] bg-[#AFA3D6] hover:bg-[#9E90CC] active:bg-[#8E7EC2] disabled:bg-[#EFEFF4] disabled:text-[#2E2C39]/45 disabled:border disabled:border-[#D5CEEC] disabled:cursor-not-allowed rounded-xl transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Analyzing Resume...</span>
                </>
              ) : (
                <span>Analyze Resume</span>
              )}
            </button>
          </div>
        </section>

        {/* Right Column: 5. Detection Results & Approval Controls */}
        <section
          aria-labelledby="detection-results-heading"
          className="lg:col-span-7 bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2
                id="detection-results-heading"
                className="font-display text-lg font-semibold text-[#2E2C39]"
              >
                3. Review &amp; Approve Detected Identifiers
              </h2>
              <p className="text-xs text-[#2E2C39]/75 mt-0.5">
                All detections start unapproved. Check only the items you want
                redacted; unchecked items stay untouched.
              </p>
            </div>

            {hasCompletedResponse && detections.length > 0 && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleSelectAllDetections}
                  className="px-3 py-1.5 text-xs font-medium text-[#2E2C39] bg-[#EFEFF4] hover:bg-[#D5CEEC] border border-[#D5CEEC] rounded-lg transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={handleDeselectAllDetections}
                  className="px-3 py-1.5 text-xs font-medium text-[#2E2C39] bg-[#FFFFFF] hover:bg-[#EFEFF4] border border-[#D5CEEC] rounded-lg transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
                >
                  Deselect All
                </button>
              </div>
            )}
          </div>

          {/* Error State */}
          {!isAnalyzing && apiError && (
            <div
              role="alert"
              className="bg-[#FFFFFF] border-2 border-[#2E2C39] rounded-xl p-5 space-y-3"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="w-5 h-5 text-[#2E2C39] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h3 className="font-display text-base font-semibold text-[#2E2C39]">
                    Unable to complete resume analysis
                  </h3>
                  <p className="text-sm text-[#2E2C39]/85 leading-relaxed">
                    {apiError.message}
                  </p>
                </div>
              </div>
              {apiError.retryable && !isEmptyInput && !noCategoriesSelected && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleAnalyzeResume}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#2E2C39] bg-[#AFA3D6] hover:bg-[#9E90CC] rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Retry Analysis</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* State A: Empty / Pre-Analysis State */}
          {!isAnalyzing && !analysisResponse && !apiError && (
            <div className="bg-[#EFEFF4]/70 border border-dashed border-[#AFA3D6] rounded-xl p-6 sm:p-8 text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-[#D5CEEC] flex items-center justify-center mx-auto">
                <FileText className="w-5 h-5 text-[#2E2C39]" aria-hidden="true" />
              </div>
              <div className="max-w-md mx-auto space-y-1.5">
                <h3 className="font-display text-base font-semibold text-[#2E2C39]">
                  {isEmptyInput
                    ? 'Paste a resume to begin'
                    : 'Ready to scan selected categories'}
                </h3>
                <p className="text-sm text-[#2E2C39]/80">
                  {isEmptyInput
                    ? 'Enter plain-text resume content on the left—or load the fictional sample resume—then click Analyze Resume to inspect identifier detections.'
                    : 'Click Analyze Resume to detect names, honorifics, pronouns, or optional contact details for manual approval.'}
                </p>
              </div>
            </div>
          )}

          {/* State B: Loading State */}
          {isAnalyzing && (
            <div aria-live="polite" className="space-y-3">
              <div className="bg-[#D5CEEC]/40 border border-[#D5CEEC] rounded-xl px-4 py-3 flex items-center gap-3 text-sm text-[#2E2C39]">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>
                  Scanning selected identifier categories via Gemini...
                </span>
              </div>
              {[1, 2, 3].map((slot) => (
                <div
                  key={slot}
                  className="border border-[#D5CEEC] rounded-xl p-4 space-y-2.5 animate-pulse"
                >
                  <div className="h-4 w-1/3 bg-[#EFEFF4] rounded" />
                  <div className="h-3 w-3/4 bg-[#EFEFF4] rounded" />
                  <div className="h-3 w-1/2 bg-[#EFEFF4] rounded" />
                </div>
              ))}
            </div>
          )}

          {/* State: OUT_OF_SCOPE or INSUFFICIENT_INPUT */}
          {!isAnalyzing &&
            analysisResponse &&
            (analysisResponse.processingStatus === 'OUT_OF_SCOPE' ||
              analysisResponse.processingStatus === 'INSUFFICIENT_INPUT') && (
              <div
                role="status"
                className="bg-[#EFEFF4] border border-[#AFA3D6] rounded-xl p-5 space-y-2"
              >
                <div className="flex items-start gap-2.5 text-[#2E2C39]">
                  <AlertTriangle
                    className="w-5 h-5 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <h3 className="font-display text-base font-semibold">
                      {analysisResponse.processingStatus === 'OUT_OF_SCOPE'
                        ? 'Submitted text is outside Resume Anonymization scope'
                        : 'More resume text is needed'}
                    </h3>
                    <p className="text-sm text-[#2E2C39]/85 leading-relaxed">
                      {analysisResponse.generalFeedback ||
                        (analysisResponse.processingStatus === 'OUT_OF_SCOPE'
                          ? 'Bridget Resume Anonymization only analyzes candidate resumes for selected personal identifiers.'
                          : 'Please provide additional plain-text resume content so identifiers can be evaluated in context.')}
                    </p>
                  </div>
                </div>
              </div>
            )}

          {/* State C: No Detections State */}
          {hasCompletedResponse && detections.length === 0 && (() => {
            const unselectedCategories = ALL_CATEGORIES.filter(
              (cat) => !selectedCategories.includes(cat)
            );
            return (
              <div className="bg-[#EFEFF4] border border-[#D5CEEC] rounded-xl p-6 space-y-2.5">
                <div className="flex items-center gap-2 text-[#2E2C39]">
                  <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                  <h3 className="font-display text-base font-semibold">
                    No identifiers detected
                  </h3>
                </div>
                <p className="text-sm text-[#2E2C39]/85 leading-relaxed">
                  {analysisResponse.summaryMessage}{' '}
                  {unselectedCategories.length > 0 ? (
                    <>
                      You can enable additional categories (
                      <span className="font-medium">
                        {unselectedCategories.join(', ')}
                      </span>
                      ) or inspect your text manually.
                    </>
                  ) : (
                    <>
                      All identifier categories are already enabled—inspect
                      your text manually before sharing.
                    </>
                  )}
                </p>
                {analysisResponse.validationSummary.excludedAmbiguousRepeated > 0 && (
                  <p className="text-xs text-[#2E2C39] bg-[#D5CEEC]/45 border border-[#AFA3D6] rounded-lg px-3 py-2">
                    {analysisResponse.validationSummary.excludedAmbiguousRepeated}{' '}
                    repeated match
                    {analysisResponse.validationSummary.excludedAmbiguousRepeated ===
                    1
                      ? ' had'
                      : 'es had'}{' '}
                    ambiguous context and could not be uniquely anchored without
                    guessing. Review your original text manually before sharing.
                  </p>
                )}
              </div>
            );
          })()}

          {/* State D: Detection Results List */}
          {hasCompletedResponse && detections.length > 0 && (
            <div className="space-y-4">
              <div
                aria-live="polite"
                className="bg-[#EFEFF4] border border-[#D5CEEC] rounded-xl px-4 py-3 space-y-1.5 text-xs sm:text-sm text-[#2E2C39]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-semibold">Detection results:</span>{' '}
                    {detections.length} detected ·{' '}
                    <span className="font-semibold tabular-nums">
                      {approvedCount} approved
                    </span>{' '}
                    for redaction
                  </span>
                  {analysisResponse.model && (
                    <span className="text-xs text-[#2E2C39]/75">
                      {analysisResponse.model}
                    </span>
                  )}
                </div>

                {analysisResponse.generalFeedback && (
                  <p className="text-xs text-[#2E2C39]/80 leading-relaxed">
                    {analysisResponse.generalFeedback}
                  </p>
                )}

                {analysisResponse.preservedContentSummary && (
                  <p className="text-xs text-[#2E2C39]/75 leading-relaxed">
                    <span className="font-semibold text-[#2E2C39]">
                      Preserved content:{' '}
                    </span>
                    {analysisResponse.preservedContentSummary}
                  </p>
                )}
              </div>

              {(uncertainCount > 0 ||
                analysisResponse.validationSummary.excludedAmbiguousRepeated >
                  0) && (
                <div
                  role="status"
                  className="bg-[#D5CEEC]/45 border border-[#AFA3D6] rounded-xl px-4 py-2.5 flex items-start gap-2.5 text-xs text-[#2E2C39]"
                >
                  <AlertTriangle
                    className="w-4 h-4 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    {uncertainCount > 0 && (
                      <>
                        {uncertainCount} detection
                        {uncertainCount === 1 ? ' is' : 's are'} flagged as{' '}
                        <strong>low-confidence or ambiguous</strong>—verify
                        surrounding context carefully before approving.{' '}
                      </>
                    )}
                    {analysisResponse.validationSummary
                      .excludedAmbiguousRepeated > 0 && (
                      <>
                        {
                          analysisResponse.validationSummary
                            .excludedAmbiguousRepeated
                        }{' '}
                        repeated match
                        {analysisResponse.validationSummary
                          .excludedAmbiguousRepeated === 1
                          ? ' was'
                          : 'es were'}{' '}
                        excluded because context could not distinguish which
                        occurrence to redact.
                      </>
                    )}
                  </span>
                </div>
              )}

              <div className="space-y-3">
                {detections.map((item) => {
                  const needsCarefulReview =
                    item.isAmbiguous || item.confidence === 'LOW';
                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-4 transition-colors ${
                        item.approved
                          ? 'bg-[#D5CEEC]/30 border-[#AFA3D6]'
                          : needsCarefulReview
                            ? 'bg-[#FFFFFF] border-[#AFA3D6]'
                            : 'bg-[#FFFFFF] border-[#D5CEEC]'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          id={`approve-${item.id}`}
                          type="checkbox"
                          checked={item.approved}
                          onChange={() => handleToggleDetection(item.id)}
                          className="mt-1 h-4 w-4 rounded border-[#2E2C39]/40 accent-[#2E2C39] cursor-pointer shrink-0"
                        />

                        <div className="flex-1 min-w-0 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label
                              htmlFor={`approve-${item.id}`}
                              className="text-sm sm:text-base font-semibold text-[#2E2C39] cursor-pointer break-words"
                            >
                              &ldquo;{item.originalText}&rdquo;
                              <span className="mx-2 text-[#2E2C39]/40 font-normal">
                                →
                              </span>
                              <span className="font-mono text-xs sm:text-sm font-medium text-[#2E2C39]">
                                {item.replacementPlaceholder}
                              </span>
                            </label>

                            <span
                              className={`text-xs font-semibold whitespace-nowrap ${
                                item.approved
                                  ? 'text-[#2E2C39]'
                                  : 'text-[#2E2C39]/65'
                              }`}
                            >
                              {item.approved
                                ? 'Approved for redaction'
                                : 'Unapproved / Kept'}
                            </span>
                          </div>

                          {/* Unboxed metadata row */}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#2E2C39]/75 tabular-nums">
                            <span className="font-medium text-[#2E2C39]">
                              {item.category}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{item.confidence} confidence</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              Position {item.startIndex}–{item.endIndex}
                            </span>
                            {needsCarefulReview && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-semibold text-[#2E2C39]">
                                  Needs manual review (
                                  {item.isAmbiguous
                                    ? 'ambiguous match'
                                    : 'low confidence'}
                                  )
                                </span>
                              </>
                            )}
                          </div>

                          {/* Context snippet */}
                          <p className="text-xs sm:text-sm text-[#2E2C39]/90 bg-[#EFEFF4] border border-[#D5CEEC] rounded-lg px-3 py-2 leading-relaxed break-words">
                            <span className="font-medium text-[#2E2C39]/70 mr-1.5">
                              Context:
                            </span>
                            {renderHighlightedSnippet(
                              item.contextSnippet,
                              item.originalText
                            )}
                          </p>

                          <p className="text-xs text-[#2E2C39]/80 leading-relaxed">
                            {item.rationale}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* 6. Generate Anonymized Resume Action */}
              <div className="pt-3 border-t border-[#EFEFF4] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <p className="text-xs text-[#2E2C39]/75">
                  {approvedCount === 0
                    ? 'Approve at least one detection above to generate the anonymized resume.'
                    : `Ready to apply ${approvedCount} approved replacement${
                        approvedCount === 1 ? '' : 's'
                      } to your original text.`}
                </p>

                <button
                  type="button"
                  onClick={handleGenerateAnonymizedResume}
                  disabled={approvedCount === 0}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#2E2C39] bg-[#AFA3D6] hover:bg-[#9E90CC] active:bg-[#8E7EC2] disabled:bg-[#EFEFF4] disabled:text-[#2E2C39]/45 disabled:border disabled:border-[#D5CEEC] disabled:cursor-not-allowed rounded-xl transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
                >
                  <Check className="w-4 h-4" aria-hidden="true" />
                  <span>Generate Anonymized Resume</span>
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* 7. Final Anonymized Resume Preview */}
      {redactionResult && (
        <section
          aria-labelledby="final-preview-heading"
          className="bg-[#FFFFFF] border border-[#AFA3D6] rounded-2xl p-6 sm:p-7 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h2
                id="final-preview-heading"
                className="font-display text-xl font-semibold text-[#2E2C39]"
              >
                4. Final Anonymized Resume Preview
              </h2>
              <p className="text-sm text-[#2E2C39]/80 mt-0.5">
                {redactionResult.preservedNote}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleCopyResult}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-[#2E2C39] bg-[#AFA3D6] hover:bg-[#9E90CC] rounded-lg transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" aria-hidden="true" />
                    <span>Copy Result</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleStartNewReview}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#2E2C39] bg-[#EFEFF4] hover:bg-[#D5CEEC] border border-[#D5CEEC] rounded-lg transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span>Start New Review</span>
              </button>
            </div>
          </div>

          {copyError && (
            <div
              role="status"
              className="bg-[#EFEFF4] border border-[#AFA3D6] rounded-xl px-4 py-2.5 text-xs sm:text-sm text-[#2E2C39]"
            >
              {copyError}
            </div>
          )}

          {isPreviewStale && (
            <div
              role="status"
              className="bg-[#D5CEEC]/55 border border-[#AFA3D6] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-[#2E2C39]"
            >
              <span>
                Your detection approvals changed after this preview was generated.
              </span>
              <button
                type="button"
                onClick={handleGenerateAnonymizedResume}
                disabled={approvedCount === 0}
                className="font-semibold underline underline-offset-2 hover:opacity-80 disabled:opacity-40 rounded px-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
              >
                Update Preview
              </button>
            </div>
          )}

          {/* Side-by-side comparison clearly distinguishing Original vs Anonymized */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-[#2E2C39]/75">
                <span>Original Submitted Resume (Unmodified)</span>
                <span className="tabular-nums">
                  {resumeText.length.toLocaleString()} chars
                </span>
              </div>
              <pre className="w-full min-h-[260px] max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[#D5CEEC] bg-[#EFEFF4]/70 p-4 text-xs sm:text-sm font-sans leading-relaxed text-[#2E2C39]/85">
                {resumeText}
              </pre>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-[#2E2C39]">
                <span>Anonymized Output (Approved Redactions Applied)</span>
                <span className="tabular-nums">
                  {redactionResult.appliedCount} replacement
                  {redactionResult.appliedCount === 1 ? '' : 's'}
                </span>
              </div>
              <textarea
                aria-label="Final anonymized resume text"
                readOnly
                value={redactionResult.anonymizedText}
                rows={12}
                className="w-full min-h-[260px] max-h-[420px] rounded-xl border border-[#AFA3D6] bg-[#FFFFFF] p-4 text-xs sm:text-sm leading-relaxed text-[#2E2C39] focus:outline-none focus:ring-2 focus:ring-[#AFA3D6]"
              />
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
