export type WorkspaceView = 'dashboard' | 'anonymize' | 'auditor';

export interface NavItem {
  id: WorkspaceView;
  label: string;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'anonymize', label: 'Resume Anonymization' },
  { id: 'auditor', label: 'Screening Criteria Auditor' },
];
