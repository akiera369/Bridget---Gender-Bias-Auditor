import { ArrowRight, ClipboardCheck, FileSearch, ShieldAlert, UserCheck } from 'lucide-react';
import { WorkspaceView } from '../../types/navigation';

interface DashboardViewProps {
  onNavigate: (view: WorkspaceView) => void;
}

const GUARDRAILS = [
  'Focuses exclusively on inbound applicant screening.',
  'Does not infer applicant gender from names, pronouns, or institutions.',
  'Does not score or rank individual candidates.',
  'Does not make hiring or rejection decisions.',
  'Requires human review of all AI-generated recommendations.',
];

export function DashboardView({ onNavigate }: DashboardViewProps) {
  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8 sm:space-y-10">
      {/* Dashboard Introduction */}
      <section
        aria-labelledby="dashboard-hero-heading"
        className="bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 sm:p-8 lg:p-10"
      >
        <div className="max-w-3xl space-y-4">
          <p className="text-sm font-medium text-[#2E2C39]/75">
            Inbound Applicant Screening · Gender Equality Decision Support
          </p>

          <h1
            id="dashboard-hero-heading"
            className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#2E2C39] text-balance"
          >
            Fairer screening starts here.
          </h1>

          <p className="text-base sm:text-lg leading-relaxed text-[#2E2C39]/85">
            Bridget helps HR professionals review inbound applicant screening
            materials through AI-assisted resume anonymization and contextual
            screening criteria audits—supporting objective evaluation while
            keeping recruiters in full control.
          </p>

          <div className="pt-2">
            <div className="bg-[#EFEFF4] border border-[#D5CEEC] rounded-xl px-4 py-3.5 flex items-start gap-3">
              <ShieldAlert
                className="w-5 h-5 text-[#2E2C39] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p className="text-sm leading-relaxed text-[#2E2C39]/85">
                <span className="font-semibold text-[#2E2C39]">
                  Privacy &amp; decision-support notice:
                </span>{' '}
                Bridget does not store submitted text in an application database,
                and sends text to the Google Gemini API with{' '}
                <code>store: false</code>. Because third-party AI and network
                infrastructure handling cannot be independently verified, avoid
                entering sensitive live personal data without authorization. AI
                outputs may be incomplete or incorrect and do not guarantee the
                absence of discrimination—human judgment is always required.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Two Primary Feature Cards */}
      <section aria-labelledby="workspaces-heading">
        <div className="mb-5">
          <h2
            id="workspaces-heading"
            className="font-display text-xl font-semibold text-[#2E2C39]"
          >
            Choose a Screening Workspace
          </h2>
          <p className="text-sm text-[#2E2C39]/75 mt-1">
            Select one of Bridget&apos;s two dedicated tools to begin your review.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          {/* Card 1: Resume Anonymization */}
          <article className="bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 sm:p-7 flex flex-col justify-between transition-colors hover:border-[#AFA3D6]">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="w-11 h-11 rounded-xl bg-[#D5CEEC] flex items-center justify-center shrink-0">
                  <UserCheck className="w-5 h-5 text-[#2E2C39]" aria-hidden="true" />
                </div>
                <span className="text-xs font-medium text-[#2E2C39]/70 whitespace-nowrap">
                  Workspace 01 · Blind Review
                </span>
              </div>

              <div>
                <h3 className="font-display text-xl font-semibold text-[#2E2C39]">
                  Resume Anonymization
                </h3>
                <p className="mt-2 text-sm sm:text-base leading-relaxed text-[#2E2C39]/85">
                  Detect and review names, honorifics, gendered pronouns, and
                  optional contact information before applying approved redactions.
                </p>
              </div>

              <div className="pt-2 border-t border-[#EFEFF4] space-y-2 text-sm text-[#2E2C39]/80">
                <p className="font-medium text-[#2E2C39]">Review workflow:</p>
                <ol className="space-y-1.5 list-decimal pl-5">
                  <li>Paste plain-text resume and select identifier categories</li>
                  <li>Inspect detected spans and approve individual redactions</li>
                  <li>Generate anonymized text with qualifications preserved</li>
                </ol>
              </div>
            </div>

            <div className="pt-6 mt-6 border-t border-[#EFEFF4]">
              <button
                type="button"
                onClick={() => onNavigate('anonymize')}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#2E2C39] bg-[#AFA3D6] hover:bg-[#9E90CC] active:bg-[#8E7EC2] rounded-lg transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
              >
                <span>Open Resume Anonymization</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </article>

          {/* Card 2: Screening Criteria Auditor */}
          <article className="bg-[#FFFFFF] border border-[#D5CEEC] rounded-2xl p-6 sm:p-7 flex flex-col justify-between transition-colors hover:border-[#AFA3D6]">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="w-11 h-11 rounded-xl bg-[#D5CEEC] flex items-center justify-center shrink-0">
                  <FileSearch className="w-5 h-5 text-[#2E2C39]" aria-hidden="true" />
                </div>
                <span className="text-xs font-medium text-[#2E2C39]/70 whitespace-nowrap">
                  Workspace 02 · Criteria Audit
                </span>
              </div>

              <div>
                <h3 className="font-display text-xl font-semibold text-[#2E2C39]">
                  Screening Criteria Auditor
                </h3>
                <p className="mt-2 text-sm sm:text-base leading-relaxed text-[#2E2C39]/85">
                  Review ATS screening templates, knockout questions, and candidate
                  evaluation criteria for potential gender bias and unfair barriers.
                </p>
              </div>

              <div className="pt-2 border-t border-[#EFEFF4] space-y-2 text-sm text-[#2E2C39]/80">
                <p className="font-medium text-[#2E2C39]">Audit capabilities:</p>
                <ol className="space-y-1.5 list-decimal pl-5">
                  <li>Optional role context (title &amp; core responsibilities)</li>
                  <li>Highlighted findings with contextual risk explanations</li>
                  <li>Indicative 0–100 score breakdown &amp; editable rewrites</li>
                </ol>
              </div>
            </div>

            <div className="pt-6 mt-6 border-t border-[#EFEFF4]">
              <button
                type="button"
                onClick={() => onNavigate('auditor')}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#2E2C39] bg-[#AFA3D6] hover:bg-[#9E90CC] active:bg-[#8E7EC2] rounded-lg transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
              >
                <span>Open Screening Auditor</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </article>
        </div>
      </section>

      {/* Scope and Ethical Guardrails */}
      <section
        aria-labelledby="guardrails-heading"
        className="bg-[#D5CEEC]/60 border border-[#D5CEEC] rounded-2xl p-6 sm:p-7"
      >
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-6">
          <div className="md:max-w-xs space-y-1.5">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-[#2E2C39]" aria-hidden="true" />
              <h2
                id="guardrails-heading"
                className="font-display text-lg font-semibold text-[#2E2C39]"
              >
                Scope &amp; Ethical Guardrails
              </h2>
            </div>
            <p className="text-sm text-[#2E2C39]/80 leading-relaxed">
              Bridget is built strictly as a human-in-the-loop auditing aid for
              equitable inbound screening.
            </p>
          </div>

          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2.5 text-sm text-[#2E2C39] flex-1">
            {GUARDRAILS.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className="mt-2 w-1.5 h-1.5 rounded-full bg-[#2E2C39] shrink-0"
                />
                <span className="leading-relaxed">{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
