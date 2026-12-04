export function Footer() {
  return (
    <footer className="border-t border-[#D5CEEC] bg-[#FFFFFF] mt-auto">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-sm text-[#2E2C39]/80">
          <div>
            <span className="font-display font-semibold text-[#2E2C39]">
              Bridget
            </span>
            <span className="mx-2 text-[#2E2C39]/40" aria-hidden="true">
              ·
            </span>
            <span>
              AI-Powered Gender Bias Auditor for Inbound Applicant Screening
            </span>
          </div>
          <p className="text-xs text-[#2E2C39]/70">
            Decision-support tool only · Not a hiring decision or fairness guarantee · Human review required
          </p>
        </div>
      </div>
    </footer>
  );
}
