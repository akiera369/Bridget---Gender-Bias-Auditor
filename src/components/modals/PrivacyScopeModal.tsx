import { useEffect, useRef } from 'react';
import { ShieldCheck, X } from 'lucide-react';

interface PrivacyScopeModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function PrivacyScopeModal({ isOpen, onClose }: PrivacyScopeModalProps) {
  const modalPanelRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }

      if (event.key === 'Tab' && modalPanelRef.current) {
        const focusable = Array.from(
          modalPanelRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#2E2C39]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-scope-title"
      onClick={onClose}
    >
      <div
        ref={modalPanelRef}
        className="w-full max-w-lg max-h-[calc(100vh-2rem)] overflow-y-auto bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 sm:p-7 text-[#2E2C39]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#D5CEEC] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-[#2E2C39]" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="privacy-scope-title"
                className="font-display text-lg font-semibold text-[#2E2C39]"
              >
                Privacy &amp; Project Scope
              </h2>
              <p className="text-xs text-[#2E2C39]/75">
                How Bridget handles submitted screening materials
              </p>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close Privacy and Scope dialog"
            className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#2E2C39]/75 hover:text-[#2E2C39] hover:bg-[#EFEFF4] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 text-sm leading-relaxed text-[#2E2C39]/90">
          <div className="bg-[#EFEFF4] border border-[#D5CEEC] rounded-xl p-4 space-y-2">
            <h3 className="font-display font-semibold text-[#2E2C39]">
              Data Handling &amp; Processing Notice
            </h3>
            <ul className="space-y-1.5 text-[#2E2C39]/85 list-disc pl-5">
              <li>
                <strong>Bridget application storage:</strong> Bridget has no
                application database, user accounts, or audit history. It does not
                persist submitted resumes or screening criteria, sets{' '}
                <code>Cache-Control: no-store</code> on API responses, and does
                not log submitted text.
              </li>
              <li>
                <strong>Data transmitted to Gemini:</strong> Submitted text (and
                optional Role Context) is sent from the Bridget backend to the
                Google Gemini Interactions API with <code>store: false</code>{' '}
                configured on the request.
              </li>
              <li>
                <strong>Third-party processing &amp; unverified retention:</strong>{' '}
                Bridget cannot independently verify or guarantee how external AI
                or hosting infrastructure providers temporarily buffer, log, or
                retain transmitted data under your API terms. Avoid submitting
                sensitive live personal data without authorization.
              </li>
            </ul>
          </div>

          <div>
            <h3 className="font-display font-semibold text-[#2E2C39] mb-2">
              Strict Inbound Screening Boundaries
            </h3>
            <ul className="space-y-1.5 text-[#2E2C39]/85 list-disc pl-5">
              <li>
                Decision-support aid limited strictly to{' '}
                <strong>Resume Anonymization</strong> and{' '}
                <strong>Screening Criteria Auditing</strong> during inbound
                screening.
              </li>
              <li>
                Does not audit job advertisements, full job descriptions, general HR
                policies, or interview stages.
              </li>
              <li>
                Does not infer applicant gender, score individual candidates, rank
                applicants, or make hiring decisions.
              </li>
              <li>
                AI-generated detections, scores, and rewrites can be incomplete or
                inaccurate and do not guarantee unbiased screening or legal
                compliance. Human review and explicit approval are always
                required.
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 text-sm font-semibold text-[#2E2C39] bg-[#AFA3D6] hover:bg-[#9E90CC] rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
