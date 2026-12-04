import type { RoleContextInput } from '../types/audit';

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
