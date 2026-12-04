import { Fragment, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Eraser,
  FileSearch,
  Info,
  Loader2,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import {
  FICTIONAL_SAMPLE_CRITERIA,
  FICTIONAL_SAMPLE_ROLE_CONTEXT,
} from '../../constants/fictionalSamples';
import {
  auditScreeningCriteriaWithApi,
  BridgetClientApiError,
} from '../../services/bridgetApi';
import {
  RoleContextInput,
  ScreeningAuditResult,
  ScreeningFinding,
} from '../../types/audit';
import { WorkspaceView } from '../../types/navigation';
import {
  applySingleRewriteSafely,
  buildInitialRevisedCriteria,
} from '../../utils/inclusivityScoring';
import { InclusivityScorePanel } from '../auditor/InclusivityScorePanel';
import { ScreeningFindingCard } from '../auditor/ScreeningFindingCard';

interface ScreeningCriteriaAuditorWorkspaceProps {
  onNavigate: (view: WorkspaceView) => void;
}

function renderHighlightedCriteria(
  text: string,
  findings: ScreeningFinding[],
  selectedFindingId: string | null,
  onSelectFinding: (id: string) => void
) {
  if (findings.length === 0) {
    return <span>{text}</span>;
  }

  const sorted = [...findings].sort((a, b) => a.startIndex - b.startIndex);
  const parts: Array<{ key: string; content: string; finding?: ScreeningFinding }> =
    [];
  let cursor = 0;

  for (const finding of sorted) {
    if (
      finding.startIndex < cursor ||
      finding.endIndex > text.length ||
      text.slice(finding.startIndex, finding.endIndex) !== finding.flaggedText
    ) {
      continue;
    }

    if (finding.startIndex > cursor) {
      parts.push({
        key: `plain_${cursor}`,
        content: text.slice(cursor, finding.startIndex),
      });
    }

    parts.push({
      key: finding.id,
      content: text.slice(finding.startIndex, finding.endIndex),
      finding,
    });

    cursor = finding.endIndex;
  }

  if (cursor < text.length) {
    parts.push({
      key: `plain_tail_${cursor}`,
      content: text.slice(cursor),
    });
  }

  return (
    <Fragment>
      {parts.map((part) => {
        if (!part.finding) {
          return <span key={part.key}>{part.content}</span>;
        }
        const isSelected = selectedFindingId === part.finding.id;
        return (
          <button
            key={part.key}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onSelectFinding(part.finding!.id)}
            className={`inline text-left rounded px-1 py-0.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39] ${
              isSelected
                ? 'bg-[#AFA3D6] text-[#2E2C39] font-semibold underline decoration-2 underline-offset-2'
                : 'bg-[#D5CEEC] text-[#2E2C39] hover:bg-[#AFA3D6]/70 underline decoration-[#2E2C39]/50 underline-offset-2'
            }`}
            title={`${part.finding.riskLevel} Risk · ${part.finding.biasCategory}`}
          >
            {part.content}
          </button>
        );
      })}
    </Fragment>
  );
}

export function ScreeningCriteriaAuditorWorkspace({
  onNavigate,
}: ScreeningCriteriaAuditorWorkspaceProps) {
  const [criteriaText, setCriteriaText] = useState('');
  const [roleContext, setRoleContext] = useState<RoleContextInput>({
    jobTitle: '',
    mainResponsibilities: '',
  });

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [auditResult, setAuditResult] = useState<ScreeningAuditResult | null>(
    null
  );
  const [apiError, setApiError] = useState<{
    message: string;
    retryable: boolean;
  } | null>(null);
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(
    null
  );

  const [revisedText, setRevisedText] = useState('');
  const [isResetToOriginal, setIsResetToOriginal] = useState(false);
  const [hasUserEditedRevision, setHasUserEditedRevision] = useState(false);
  const [appliedFindingIds, setAppliedFindingIds] = useState<string[]>([]);
  const [rewriteNotice, setRewriteNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const isEmptyInput = criteriaText.trim().length === 0;

  const cancelInFlightRequest = () => {
    requestIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
  };

  const resetAuditOutputs = () => {
    setAuditResult(null);
    setApiError(null);
    setSelectedFindingId(null);
    setRevisedText('');
    setAppliedFindingIds([]);
    setIsResetToOriginal(false);
    setHasUserEditedRevision(false);
    setRewriteNotice(null);
    setCopied(false);
    setCopyError(null);
  };

  const handleCriteriaChange = (nextValue: string) => {
    setCriteriaText(nextValue);
    if (auditResult || apiError) {
      resetAuditOutputs();
    }
  };

  const handleRoleContextChange = (
    field: keyof RoleContextInput,
    value: string
  ) => {
    setRoleContext((prev) => ({
      ...prev,
      [field]: value,
    }));
    if (auditResult || apiError) {
      resetAuditOutputs();
    }
  };

  const handleLoadSample = () => {
    cancelInFlightRequest();
    setIsAnalyzing(false);
    setCriteriaText(FICTIONAL_SAMPLE_CRITERIA);
    setRoleContext(FICTIONAL_SAMPLE_ROLE_CONTEXT);
    resetAuditOutputs();
  };

  const handleClearText = () => {
    cancelInFlightRequest();
    setIsAnalyzing(false);
    setCriteriaText('');
    setRoleContext({ jobTitle: '', mainResponsibilities: '' });
    resetAuditOutputs();
  };

  const handleAnalyzeCriteria = async () => {
    if (isEmptyInput || isAnalyzing) return;

    cancelInFlightRequest();
    const currentRequestId = requestIdRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsAnalyzing(true);
    resetAuditOutputs();

    try {
      const result = await auditScreeningCriteriaWithApi({
        text: criteriaText,
        roleContext,
        signal: controller.signal,
      });

      if (currentRequestId !== requestIdRef.current) return;

      setAuditResult(result);

      if (result.status === 'COMPLETED' || result.status === 'NO_FINDINGS') {
        // Keep original submitted criteria untouched in the editor initially;
        // never auto-apply every suggested rewrite without user review.
        setRevisedText(result.originalCriteriaSnapshot);
        setAppliedFindingIds([]);
        setIsResetToOriginal(false);
        setHasUserEditedRevision(false);
        if (result.findings.length > 0) {
          setSelectedFindingId(result.findings[0].id);
        }
      }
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
            'An unexpected error occurred while auditing screening criteria. Your text has been preserved—please try again.',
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

  const handleSelectFinding = (findingId: string) => {
    setSelectedFindingId(findingId);
    const el = document.getElementById(`finding-card-${findingId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleApplyRewrite = (finding: ScreeningFinding) => {
    if (!auditResult) return;

    if (appliedFindingIds.includes(finding.id)) {
      setRewriteNotice('This rewrite has already been applied to the editor.');
      return;
    }

    setRewriteNotice(null);
    setCopied(false);

    // When the user has not typed manual edits into the editor, reconstruct
    // deterministically from originalCriteriaSnapshot using exact span offsets
    // processed from highest startIndex to lowest startIndex.
    if (!hasUserEditedRevision) {
      const nextAppliedIds = [...appliedFindingIds, finding.id];
      const selectedFindings = auditResult.findings.filter((item) =>
        nextAppliedIds.includes(item.id)
      );
      const updated = buildInitialRevisedCriteria(
        auditResult.originalCriteriaSnapshot,
        selectedFindings
      );
      setRevisedText(updated);
      setAppliedFindingIds(nextAppliedIds);
      setIsResetToOriginal(false);
      return;
    }

    // After manual user edits, only replace if the flagged clause matches uniquely;
    // never replace ambiguous/repeated occurrences or append duplicate lines.
    const outcome = applySingleRewriteSafely(revisedText, finding);
    if (outcome.status === 'APPLIED') {
      setRevisedText(outcome.updatedText);
      setIsResetToOriginal(false);
      setAppliedFindingIds((prev) => [...prev, finding.id]);
    } else {
      setRewriteNotice(outcome.message);
    }
  };

  const handleLoadSuggestedDraft = () => {
    if (!auditResult) return;
    setRevisedText(auditResult.suggestedRevisedCriteria);
    setAppliedFindingIds(auditResult.findings.map((f) => f.id));
    setIsResetToOriginal(false);
    setHasUserEditedRevision(false);
    setRewriteNotice(null);
    setCopied(false);
  };

  const handleResetToOriginal = () => {
    if (!auditResult) return;
    setRevisedText(auditResult.originalCriteriaSnapshot);
    setAppliedFindingIds([]);
    setIsResetToOriginal(true);
    setHasUserEditedRevision(false);
    setRewriteNotice(null);
    setCopied(false);
  };

  const handleCopyRevised = async () => {
    if (!revisedText.trim()) return;
    setCopyError(null);
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(revisedText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
      setCopyError(
        'Clipboard access is unavailable in this browser context. Select the revised criteria below and copy manually.'
      );
    }
  };

  const showCompletedAudit =
    !isAnalyzing &&
    auditResult !== null &&
    auditResult.processingStatus === 'COMPLETED' &&
    (auditResult.status === 'COMPLETED' || auditResult.status === 'NO_FINDINGS');

  const showSuggestedDraftReference =
    showCompletedAudit &&
    auditResult !== null &&
    auditResult.findings.length > 0 &&
    auditResult.suggestedRevisedCriteria !==
      auditResult.originalCriteriaSnapshot;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      {/* Back Navigation */}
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
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-[#D5CEEC] flex items-center justify-center shrink-0 mt-0.5">
            <FileSearch className="w-5 h-5 text-[#2E2C39]" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#2E2C39]">
              Screening Criteria Auditor
            </h1>
            <p className="text-sm sm:text-base text-[#2E2C39]/85 max-w-3xl leading-relaxed">
              Review inbound ATS screening templates, knockout questions, and
              candidate evaluation criteria for potential gender bias and unfair
              barriers. Bridget provides decision support for human reviewers and
              does not make hiring decisions or evaluate individual applicants.
            </p>
          </div>
        </div>

        <div className="bg-[#EFEFF4] border border-[#D5CEEC] rounded-xl px-4 py-3 flex items-start gap-3 text-sm text-[#2E2C39]/85">
          <Info className="w-4 h-4 text-[#2E2C39] shrink-0 mt-0.5" aria-hidden="true" />
          <p>
            <span className="font-semibold text-[#2E2C39]">
              Decision support &amp; human oversight:
            </span>{' '}
            Bridget sends your screening text to Google Gemini through a
            stateless endpoint (without storing submitted materials in a Bridget
            database), computes weighted rubric scores on the server, and leaves
            all edits under your control. Findings are contextual suggestions—not
            legal determinations or guarantees that bias is absent—and may be
            incomplete.
          </p>
        </div>
      </section>

      {/* 2. Screening Criteria Input & 3. Optional Role Context */}
      <section
        aria-labelledby="criteria-input-heading"
        className="bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 sm:p-7 space-y-6"
      >
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2
                id="criteria-input-heading"
                className="font-display text-lg font-semibold text-[#2E2C39]"
              >
                1. Screening Criteria Input
              </h2>
              <p className="text-sm text-[#2E2C39]/75 mt-0.5">
                Paste ATS screening templates, knockout questions, or evaluation
                criteria used during inbound applicant screening.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleLoadSample}
                disabled={isAnalyzing}
                className="text-xs font-medium text-[#2E2C39] bg-[#EFEFF4] hover:bg-[#D5CEEC] border border-[#D5CEEC] px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
              >
                Load Fictional Sample
              </button>
              <button
                type="button"
                onClick={handleClearText}
                disabled={
                  (criteriaText.length === 0 &&
                    roleContext.jobTitle.length === 0 &&
                    roleContext.mainResponsibilities.length === 0) ||
                  isAnalyzing
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-[#2E2C39]/80 hover:text-[#2E2C39] px-3 py-1.5 rounded-lg hover:bg-[#EFEFF4] transition-colors whitespace-nowrap disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
              >
                <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear Text</span>
              </button>
            </div>
          </div>

          <label htmlFor="screening-criteria-textarea" className="sr-only">
            ATS screening criteria, knockout questions, or evaluation criteria
          </label>
          <textarea
            id="screening-criteria-textarea"
            value={criteriaText}
            onChange={(e) => handleCriteriaChange(e.target.value)}
            readOnly={isAnalyzing}
            rows={7}
            placeholder={`Example (fictional):\n1. Must have zero employment gaps exceeding 3 months in the past 5 years.\n2. Candidate should project a commanding presence and energetic personality fit.\n3. Proficient in spreadsheet reconciliation and preparing weekly vendor invoice summaries.`}
            className="w-full rounded-xl border border-[#D5CEEC] bg-[#FFFFFF] px-4 py-3 text-sm leading-relaxed text-[#2E2C39] placeholder:text-[#2E2C39]/45 focus:outline-none focus:border-[#AFA3D6] focus:ring-2 focus:ring-[#AFA3D6]/60 resize-y"
          />

          <div className="flex items-center justify-between text-xs text-[#2E2C39]/70 tabular-nums">
            <span>
              Supports ATS templates, knockout questions, and scoring rubrics
            </span>
            <span>{criteriaText.length.toLocaleString()} characters</span>
          </div>
        </div>

        {/* 3. Optional Role Context */}
        <div className="pt-5 border-t border-[#EFEFF4] space-y-4">
          <div className="space-y-1">
            <h3 className="font-display text-base font-semibold text-[#2E2C39]">
              2. Optional Role Context{' '}
              <span className="text-xs font-normal text-[#2E2C39]/70">
                (Not required · Reference only)
              </span>
            </h3>
            <p className="text-xs sm:text-sm text-[#2E2C39]/80 leading-relaxed">
              Providing a job title and main responsibilities helps evaluate
              whether a screening requirement is genuinely relevant to the role.
              Bridget uses this context solely to assess your screening criteria
              and does not audit the job title or responsibilities themselves.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-4 space-y-1.5">
              <label
                htmlFor="role-job-title"
                className="block text-xs font-semibold text-[#2E2C39]"
              >
                Job Title (Optional)
              </label>
              <input
                id="role-job-title"
                type="text"
                value={roleContext.jobTitle}
                readOnly={isAnalyzing}
                onChange={(e) =>
                  handleRoleContextChange('jobTitle', e.target.value)
                }
                placeholder="e.g., Administrative Coordinator"
                className="w-full rounded-xl border border-[#D5CEEC] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#2E2C39] placeholder:text-[#2E2C39]/45 focus:outline-none focus:border-[#AFA3D6] focus:ring-2 focus:ring-[#AFA3D6]/60"
              />
            </div>

            <div className="md:col-span-8 space-y-1.5">
              <label
                htmlFor="role-responsibilities"
                className="block text-xs font-semibold text-[#2E2C39]"
              >
                Main Responsibilities (Optional)
              </label>
              <textarea
                id="role-responsibilities"
                rows={2}
                value={roleContext.mainResponsibilities}
                readOnly={isAnalyzing}
                onChange={(e) =>
                  handleRoleContextChange('mainResponsibilities', e.target.value)
                }
                placeholder="e.g., Coordinate meeting schedules, verify vendor invoices, and prepare weekly spreadsheet summaries."
                className="w-full rounded-xl border border-[#D5CEEC] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#2E2C39] placeholder:text-[#2E2C39]/45 focus:outline-none focus:border-[#AFA3D6] focus:ring-2 focus:ring-[#AFA3D6]/60 resize-y"
              />
            </div>
          </div>
        </div>

        {/* 4. Analyze Action */}
        <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-xs text-[#2E2C39]/75">
            {isEmptyInput
              ? 'Paste screening criteria above or load the fictional sample to begin.'
              : 'Ready to run contextual screening bias audit.'}
          </p>

          <button
            type="button"
            onClick={handleAnalyzeCriteria}
            disabled={isEmptyInput || isAnalyzing}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-[#2E2C39] bg-[#AFA3D6] hover:bg-[#9E90CC] active:bg-[#8E7EC2] disabled:bg-[#EFEFF4] disabled:text-[#2E2C39]/45 disabled:border disabled:border-[#D5CEEC] disabled:cursor-not-allowed rounded-xl transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Analyzing Screening Criteria...</span>
              </>
            ) : (
              <span>Analyze Screening Criteria</span>
            )}
          </button>
        </div>
      </section>

      {/* State: Empty Pre-Analysis Prompt */}
      {!isAnalyzing && !auditResult && !apiError && (
        <section className="bg-[#FFFFFF] border border-dashed border-[#AFA3D6] rounded-2xl p-8 text-center space-y-2.5">
          <div className="w-11 h-11 rounded-xl bg-[#D5CEEC] flex items-center justify-center mx-auto">
            <FileSearch className="w-5 h-5 text-[#2E2C39]" aria-hidden="true" />
          </div>
          <h2 className="font-display text-base font-semibold text-[#2E2C39]">
            {isEmptyInput
              ? 'No screening criteria analyzed yet'
              : 'Click Analyze Screening Criteria to run the audit'}
          </h2>
          <p className="text-sm text-[#2E2C39]/80 max-w-lg mx-auto">
            After analysis, Bridget displays an indicative weighted inclusivity
            score, contextualized findings with uncertainty notes, and an
            editable revised criteria workspace.
          </p>
        </section>
      )}

      {/* State: Loading Skeleton */}
      {isAnalyzing && (
        <section aria-live="polite" className="space-y-4">
          <div className="bg-[#D5CEEC]/40 border border-[#D5CEEC] rounded-xl px-4 py-3 flex items-center gap-3 text-sm text-[#2E2C39]">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            <span>
              Auditing screening criteria via Gemini and computing weighted
              rubric factors...
            </span>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 h-56 bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 animate-pulse" />
            <div className="lg:col-span-7 h-56 bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 animate-pulse" />
          </div>
        </section>
      )}

      {/* State: API Error */}
      {!isAnalyzing && apiError && (
        <section
          role="alert"
          className="bg-[#FFFFFF] border-2 border-[#2E2C39] rounded-2xl p-6 space-y-3"
        >
          <div className="flex items-start gap-3.5">
            <AlertTriangle
              className="w-5 h-5 text-[#2E2C39] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-[#2E2C39]">
                Unable to complete screening audit
              </h2>
              <p className="text-sm text-[#2E2C39]/85 leading-relaxed">
                {apiError.message}
              </p>
            </div>
          </div>

          {apiError.retryable && !isEmptyInput && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleAnalyzeCriteria}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#2E2C39] bg-[#AFA3D6] hover:bg-[#9E90CC] rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry Audit</span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* State: OUT_OF_SCOPE or INSUFFICIENT_INPUT */}
      {!isAnalyzing &&
        auditResult &&
        (auditResult.processingStatus === 'OUT_OF_SCOPE' ||
          auditResult.processingStatus === 'INSUFFICIENT_INPUT') && (
          <section
            role="status"
            className="bg-[#FFFFFF] border border-[#AFA3D6] rounded-2xl p-6 flex items-start gap-3.5"
          >
            <AlertTriangle
              className="w-5 h-5 text-[#2E2C39] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-[#2E2C39]">
                {auditResult.processingStatus === 'OUT_OF_SCOPE'
                  ? 'Submitted material is outside Screening Criteria Auditor scope'
                  : 'More screening criteria text is needed'}
              </h2>
              <p className="text-sm text-[#2E2C39]/85 leading-relaxed">
                {auditResult.summaryMessage ||
                  (auditResult.processingStatus === 'OUT_OF_SCOPE'
                    ? 'Bridget audits inbound ATS screening templates, knockout questions, and evaluation criteria for potential gender bias.'
                    : 'Please provide additional readable ATS screening criteria or knockout questions to evaluate.')}
              </p>
            </div>
          </section>
        )}

      {/* State: Completed or No-Findings Results */}
      {showCompletedAudit && auditResult && (
        <div className="space-y-6">
          {/* Summary Strip */}
          <div
            aria-live="polite"
            className="bg-[#D5CEEC]/45 border border-[#D5CEEC] rounded-xl px-4 py-3 space-y-1.5 text-xs sm:text-sm text-[#2E2C39]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <span className="font-semibold">Audit Summary:</span>{' '}
                {auditResult.summaryMessage}
              </span>
              <span className="text-xs font-medium text-[#2E2C39]/75 break-words">
                {auditResult.roleContextUsed
                  ? 'Role Context Used (Reference Only)'
                  : 'No Role Context Provided'}
                {auditResult.model ? ` · ${auditResult.model}` : ''}
              </span>
            </div>

            {(auditResult.validationSummary.excludedAmbiguousRepeated > 0 ||
              auditResult.validationSummary.excludedNotFound > 0) && (
              <p className="text-xs text-[#2E2C39] bg-[#FFFFFF]/80 border border-[#AFA3D6] rounded-lg px-3 py-2">
                <span className="font-semibold">Manual review note: </span>
                {auditResult.validationSummary.excludedAmbiguousRepeated > 0 && (
                  <>
                    {auditResult.validationSummary.excludedAmbiguousRepeated}{' '}
                    repeated flagged phrase
                    {auditResult.validationSummary.excludedAmbiguousRepeated === 1
                      ? ' had'
                      : 's had'}{' '}
                    ambiguous context and{' '}
                    {auditResult.validationSummary.excludedAmbiguousRepeated === 1
                      ? 'was'
                      : 'were'}{' '}
                    excluded from automated highlighting.{' '}
                  </>
                )}
                {auditResult.validationSummary.excludedNotFound > 0 && (
                  <>
                    {auditResult.validationSummary.excludedNotFound} unverified
                    phrase
                    {auditResult.validationSummary.excludedNotFound === 1
                      ? ''
                      : 's'}{' '}
                    did not match exact source text and{' '}
                    {auditResult.validationSummary.excludedNotFound === 1
                      ? 'was'
                      : 'were'}{' '}
                    omitted.{' '}
                  </>
                )}
                Review repeated or similar clauses carefully below.
              </p>
            )}
          </div>

          {/* 5. Inclusivity Score + Rubric Breakdown */}
          <InclusivityScorePanel
            score={auditResult.inclusivityScore}
            scoreBreakdown={auditResult.scoreBreakdown}
            scoreDisclaimer={auditResult.scoreDisclaimer}
          />

          {/* 6. Screening Findings OR No Findings State */}
          {auditResult.status === 'NO_FINDINGS' ? (
            <section className="bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 sm:p-7 flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-[#D5CEEC] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-[#2E2C39]" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display text-lg font-semibold text-[#2E2C39]">
                  No Potential Gender Bias Findings Detected
                </h2>
                <p className="text-sm text-[#2E2C39]/85 leading-relaxed">
                  The contextual audit did not flag gendered stereotypes,
                  career-gap penalties, or arbitrary screening conditions in
                  your submitted text. Human reviewers should still verify that
                  every requirement remains strictly tied to core job
                  responsibilities.
                </p>
              </div>
            </section>
          ) : (
            <section
              aria-labelledby="findings-section-heading"
              className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
            >
              {/* Left Panel: Highlighted Submitted Criteria */}
              <div className="lg:col-span-5 bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 space-y-4 lg:sticky lg:top-24">
                <div className="space-y-1">
                  <h2
                    id="findings-section-heading"
                    className="font-display text-lg font-semibold text-[#2E2C39]"
                  >
                    Highlighted Screening Criteria
                  </h2>
                  <p className="text-xs text-[#2E2C39]/75">
                    Click any highlighted clause to focus its detailed finding
                    and contextual explanation.
                  </p>
                </div>

                <div className="rounded-xl border border-[#D5CEEC] bg-[#EFEFF4]/65 p-4 text-sm leading-relaxed text-[#2E2C39] whitespace-pre-wrap break-words">
                  {renderHighlightedCriteria(
                    auditResult.originalCriteriaSnapshot,
                    auditResult.findings,
                    selectedFindingId,
                    handleSelectFinding
                  )}
                </div>

                <div className="text-xs text-[#2E2C39]/75 flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>
                    <span className="inline-block w-3 h-3 rounded-sm bg-[#D5CEEC] align-middle mr-1.5" />
                    Flagged for review
                  </span>
                  <span>
                    <span className="inline-block w-3 h-3 rounded-sm bg-[#AFA3D6] align-middle mr-1.5" />
                    Selected finding
                  </span>
                </div>
              </div>

              {/* Right Panel: Individual Finding Cards */}
              <div className="lg:col-span-7 space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-display text-lg font-semibold text-[#2E2C39]">
                    Screening Findings ({auditResult.findings.length})
                  </h2>
                  <span className="text-xs text-[#2E2C39]/75">
                    Contextual observations for human review
                  </span>
                </div>

                <div className="space-y-4">
                  {auditResult.findings.map((finding) => (
                    <ScreeningFindingCard
                      key={finding.id}
                      finding={finding}
                      isSelected={selectedFindingId === finding.id}
                      isApplied={appliedFindingIds.includes(finding.id)}
                      onSelect={() => setSelectedFindingId(finding.id)}
                      onApplyRewrite={handleApplyRewrite}
                    />
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* 7. Revised Screening Criteria Comparison & Editor */}
          <section
            aria-labelledby="revised-criteria-heading"
            className="bg-[#FFFFFF] border border-[#AFA3D6] rounded-2xl p-6 sm:p-7 space-y-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <h2
                  id="revised-criteria-heading"
                  className="font-display text-xl font-semibold text-[#2E2C39]"
                >
                  Revised Screening Criteria (Human Review Required)
                </h2>
                <p className="text-sm text-[#2E2C39]/80">
                  Your original text stays untouched. Apply individual rewrites
                  above, load the suggested draft, or edit manually before
                  copying.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handleCopyRevised}
                  disabled={!revisedText.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-[#2E2C39] bg-[#AFA3D6] hover:bg-[#9E90CC] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
                >
                  {copied ? (
                    <>
                      <Check className="w-4 h-4" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" aria-hidden="true" />
                      <span>Copy Revised Criteria</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleResetToOriginal}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#2E2C39] bg-[#EFEFF4] hover:bg-[#D5CEEC] border border-[#D5CEEC] rounded-lg transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  <span>Reset to Original</span>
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

            {showSuggestedDraftReference && (
              <div className="bg-[#EFEFF4] border border-[#D5CEEC] rounded-xl p-4 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h3 className="text-xs sm:text-sm font-semibold text-[#2E2C39]">
                      Suggested Revised Criteria (Proposed Draft Reference)
                    </h3>
                    <p className="text-xs text-[#2E2C39]/75">
                      Compiled from all validated rewrites without altering your
                      original text. Review before loading or apply items one by
                      one above.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleLoadSuggestedDraft}
                    className="self-start sm:self-center px-3.5 py-1.5 text-xs font-semibold text-[#2E2C39] bg-[#FFFFFF] hover:bg-[#D5CEEC] border border-[#AFA3D6] rounded-lg transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
                  >
                    Load Suggested Draft into Editor
                  </button>
                </div>
                <pre className="w-full max-h-[220px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[#D5CEEC] bg-[#FFFFFF] p-3.5 text-xs sm:text-sm font-sans leading-relaxed text-[#2E2C39]">
                  {auditResult.suggestedRevisedCriteria}
                </pre>
              </div>
            )}

            {isResetToOriginal && (
              <div
                role="status"
                className="bg-[#EFEFF4] border border-[#D5CEEC] rounded-xl px-4 py-2.5 text-xs sm:text-sm text-[#2E2C39]"
              >
                Restored original submitted criteria into the editor. You can
                edit manually or click <strong>Apply Rewrite to Editor</strong>{' '}
                on any finding card above.
              </div>
            )}

            {rewriteNotice && (
              <div
                role="status"
                className="bg-[#D5CEEC]/50 border border-[#AFA3D6] rounded-xl px-4 py-2.5 flex items-start gap-2.5 text-xs sm:text-sm text-[#2E2C39]"
              >
                <AlertTriangle
                  className="w-4 h-4 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{rewriteNotice}</span>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Original Criteria Preview (Read-Only) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-[#2E2C39]/75">
                  <span>Original Submitted Criteria (Preserved)</span>
                  <span className="tabular-nums">
                    {auditResult.originalCriteriaSnapshot.length.toLocaleString()}{' '}
                    chars
                  </span>
                </div>
                <pre className="w-full min-h-[240px] max-h-[380px] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[#D5CEEC] bg-[#EFEFF4]/70 p-4 text-xs sm:text-sm font-sans leading-relaxed text-[#2E2C39]/85">
                  {auditResult.originalCriteriaSnapshot}
                </pre>
              </div>

              {/* Editable Revised Criteria */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-[#2E2C39]">
                  <label htmlFor="revised-criteria-editor">
                    Editable Revised Criteria
                    <span className="ml-2 font-normal text-[#2E2C39]/70">
                      ·{' '}
                      {isResetToOriginal
                        ? 'Original restored'
                        : hasUserEditedRevision
                          ? 'Human-edited draft'
                          : appliedFindingIds.length > 0
                            ? `${appliedFindingIds.length} rewrite${
                                appliedFindingIds.length === 1 ? '' : 's'
                              } applied`
                            : 'Starting from original — pending review'}
                    </span>
                  </label>
                  <span className="tabular-nums">
                    {revisedText.length.toLocaleString()} chars
                  </span>
                </div>

                <textarea
                  id="revised-criteria-editor"
                  value={revisedText}
                  onChange={(e) => {
                    setRevisedText(e.target.value);
                    setHasUserEditedRevision(true);
                    setIsResetToOriginal(false);
                    setRewriteNotice(null);
                    setCopied(false);
                  }}
                  rows={10}
                  className="w-full min-h-[240px] max-h-[380px] rounded-xl border border-[#AFA3D6] bg-[#FFFFFF] p-4 text-xs sm:text-sm leading-relaxed text-[#2E2C39] focus:outline-none focus:ring-2 focus:ring-[#AFA3D6] resize-y"
                />
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
