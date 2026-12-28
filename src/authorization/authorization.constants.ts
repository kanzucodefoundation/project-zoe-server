export const PERMISSIONS = {
  // Group structure
  VIEW_GROUP: {
    key: 'VIEW_GROUP',
    label: 'View Group',
    description: 'View a specific group',
  },
  VIEW_CHILD_GROUPS: {
    key: 'VIEW_CHILD_GROUPS',
    label: 'View Child Groups',
    description: 'View groups directly under a parent group',
  },
  MANAGE_GROUP: {
    key: 'MANAGE_GROUP',
    label: 'Manage Group',
    description: 'Create, edit, or delete groups',
  },
  MANAGE_MEMBERS: {
    key: 'MANAGE_MEMBERS',
    label: 'Manage Members',
    description: 'Add or remove group members',
  },

  // Attendance
  RECORD_SERVICE_ATTENDANCE: {
    key: 'RECORD_SERVICE_ATTENDANCE',
    label: 'Record Service Attendance',
    description: 'Record service attendance',
  },
  VIEW_SERVICE_ATTENDANCE: {
    key: 'VIEW_SERVICE_ATTENDANCE',
    label: 'View Service Attendance',
    description: 'View service attendance records',
  },
  RECORD_FELLOWSHIP_ATTENDANCE: {
    key: 'RECORD_FELLOWSHIP_ATTENDANCE',
    label: 'Record Fellowship Attendance',
    description: 'Record fellowship/MC attendance',
  },
  VIEW_FELLOWSHIP_ATTENDANCE: {
    key: 'VIEW_FELLOWSHIP_ATTENDANCE',
    label: 'View Fellowship Attendance',
    description: 'View fellowship attendance records',
  },

  // Reports
  SUBMIT_FELLOWSHIP_REPORT: {
    key: 'SUBMIT_FELLOWSHIP_REPORT',
    label: 'Submit Fellowship Report',
    description: 'Submit MC/fellowship reports',
  },
  VIEW_FELLOWSHIP_REPORTS: {
    key: 'VIEW_FELLOWSHIP_REPORTS',
    label: 'View Fellowship Reports',
    description: 'View fellowship report submissions',
  },
  SUBMIT_LOCATION_REPORT: {
    key: 'SUBMIT_LOCATION_REPORT',
    label: 'Submit Location Report',
    description: 'Submit location-level reports',
  },
  VIEW_LOCATION_REPORTS: {
    key: 'VIEW_LOCATION_REPORTS',
    label: 'View Location Reports',
    description: 'View location report submissions',
  },
  VIEW_FINANCE_REPORTS: {
    key: 'VIEW_FINANCE_REPORTS',
    label: 'View Finance Reports',
    description: 'View finance summaries and reports',
  },

  // Finance
  VIEW_FINANCE: {
    key: 'VIEW_FINANCE',
    label: 'View Finance',
    description: 'Access the finance section and overview dashboard',
  },
  VIEW_BUDGET: {
    key: 'VIEW_BUDGET',
    label: 'View Budget',
    description: 'View budget records',
  },
  CREATE_BUDGET: {
    key: 'CREATE_BUDGET',
    label: 'Create Budget',
    description: 'Create new budget drafts',
  },
  EDIT_BUDGET: {
    key: 'EDIT_BUDGET',
    label: 'Edit Budget',
    description: 'Edit existing draft budgets',
  },
  SUBMIT_BUDGET: {
    key: 'SUBMIT_BUDGET',
    label: 'Submit Budget',
    description: 'Submit a budget for approval',
  },
  REVIEW_BUDGET: {
    key: 'REVIEW_BUDGET',
    label: 'Review Budget',
    description: 'Review a submitted budget',
  },
  APPROVE_BUDGET: {
    key: 'APPROVE_BUDGET',
    label: 'Approve Budget',
    description: 'Approve a reviewed budget',
  },
  CREATE_REQUISITION: {
    key: 'CREATE_REQUISITION',
    label: 'Create Requisition',
    description: 'Create fund requisitions',
  },
  REVIEW_REQUISITION: {
    key: 'REVIEW_REQUISITION',
    label: 'Review Requisition',
    description: 'Review fund requisitions',
  },
  APPROVE_REQUISITION: {
    key: 'APPROVE_REQUISITION',
    label: 'Approve Requisition',
    description: 'Approve fund requisitions',
  },
  SUBMIT_ACCOUNTABILITY: {
    key: 'SUBMIT_ACCOUNTABILITY',
    label: 'Submit Accountability',
    description: 'Submit accountability reports',
  },
  REVIEW_ACCOUNTABILITY: {
    key: 'REVIEW_ACCOUNTABILITY',
    label: 'Review Accountability',
    description: 'Review accountability submissions',
  },
  APPROVE_ACCOUNTABILITY: {
    key: 'APPROVE_ACCOUNTABILITY',
    label: 'Approve Accountability',
    description: 'Approve accountability submissions',
  },

  // Administration
  MANAGE_ROLES: {
    key: 'MANAGE_ROLES',
    label: 'Manage Roles',
    description: 'Create, edit, and delete roles',
  },
  MANAGE_ROLE_ASSIGNMENTS: {
    key: 'MANAGE_ROLE_ASSIGNMENTS',
    label: 'Manage Role Assignments',
    description: 'Assign and revoke role assignments',
  },
  MANAGE_CHART_OF_ACCOUNTS: {
    key: 'MANAGE_CHART_OF_ACCOUNTS',
    label: 'Manage Chart of Accounts',
    description: 'Manage the chart of accounts',
  },
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS]['key'];

export const ALL_PERMISSIONS = Object.values(PERMISSIONS).map((p) => p.key);
