/** Static catalogs: permissions, roles, grades, positions, statuses, setting defaults. */

export const PERMISSIONS: { key: string; category: string; description: string }[] = [
  { key: 'dashboard.view', category: 'General', description: 'View the dashboard' },
  { key: 'users.view', category: 'People', description: 'View the people directory' },
  { key: 'users.manage', category: 'People', description: 'Create, edit, suspend and delete accounts' },
  { key: 'referees.view', category: 'People', description: 'View the referee directory and profiles' },
  { key: 'referees.manage', category: 'People', description: 'Edit referee profiles, grades and notes' },
  { key: 'referees.private', category: 'People', description: 'View referee contact details, earnings and administrative notes' },
  { key: 'games.view', category: 'Games', description: 'View all games' },
  { key: 'games.manage', category: 'Games', description: 'Create, edit, reschedule, cancel and archive games' },
  { key: 'games.delete', category: 'Games', description: 'Permanently delete games in bulk (including delete all)' },
  { key: 'assignments.self', category: 'Assignments', description: 'View and respond to own published assignments' },
  { key: 'assignments.view_all', category: 'Assignments', description: 'View all assignments, including drafts' },
  { key: 'assignments.manage', category: 'Assignments', description: 'Assign, reassign and remove officials' },
  { key: 'assignments.publish', category: 'Assignments', description: 'Publish assignments and approve release requests' },
  { key: 'assignments.override', category: 'Assignments', description: 'Override non-critical conflict warnings with a documented reason' },
  { key: 'availability.self', category: 'Availability', description: 'Manage own availability' },
  { key: 'availability.view_all', category: 'Availability', description: 'View availability of all officials' },
  { key: 'competitions.view', category: 'Competitions', description: 'View competitions' },
  { key: 'competitions.manage', category: 'Competitions', description: 'Create and configure competitions, requirements and fees' },
  { key: 'tournaments.view', category: 'Competitions', description: 'View tournaments' },
  { key: 'tournaments.manage', category: 'Competitions', description: 'Create tournaments, rounds and championship appointments' },
  { key: 'teams.view', category: 'Competitions', description: 'View teams' },
  { key: 'teams.manage', category: 'Competitions', description: 'Create and edit teams' },
  { key: 'venues.view', category: 'Venues', description: 'View venues and fields' },
  { key: 'venues.manage', category: 'Venues', description: 'Create and edit venues and fields' },
  { key: 'payments.self', category: 'Payments', description: 'View own earnings and statements' },
  { key: 'payments.view_all', category: 'Payments', description: 'View all payments' },
  { key: 'payments.manage', category: 'Payments', description: 'Approve, batch, adjust and mark payments paid' },
  { key: 'reports.submit', category: 'Match Reports', description: 'Submit match reports for own games' },
  { key: 'reports.view_all', category: 'Match Reports', description: 'View all match reports' },
  { key: 'reports.review', category: 'Match Reports', description: 'Approve reports and request corrections' },
  { key: 'reports.sensitive', category: 'Match Reports', description: 'View sensitive incident and injury details' },
  { key: 'assessments.self', category: 'Assessments', description: 'View own assessments' },
  { key: 'assessments.conduct', category: 'Assessments', description: 'Complete assigned assessments' },
  { key: 'assessments.view_all', category: 'Assessments', description: 'View all assessments and development history' },
  { key: 'assessments.manage', category: 'Assessments', description: 'Schedule assessments and assign assessors' },
  { key: 'certifications.self', category: 'Certifications', description: 'View own certifications' },
  { key: 'certifications.view_all', category: 'Certifications', description: 'View all certifications' },
  { key: 'certifications.manage', category: 'Certifications', description: 'Create, edit and verify certifications' },
  { key: 'messages.send', category: 'Communications', description: 'Send direct messages' },
  { key: 'messages.broadcast', category: 'Communications', description: 'Send group, crew, competition and organization messages' },
  { key: 'announcements.view', category: 'Communications', description: 'View announcements' },
  { key: 'announcements.manage', category: 'Communications', description: 'Publish and edit announcements' },
  { key: 'analytics.view', category: 'Reports', description: 'View analytics and reports' },
  { key: 'documents.view', category: 'Documents', description: 'View shared documents' },
  { key: 'documents.manage', category: 'Documents', description: 'Upload and remove documents' },
  { key: 'audit.view', category: 'Administration', description: 'View audit logs' },
  { key: 'settings.manage', category: 'Administration', description: 'Manage organization settings' },
  { key: 'system.manage', category: 'Administration', description: 'System administration, sessions and demo reset' },
  { key: 'permissions.manage', category: 'Administration', description: 'Change role permissions' },
];

const ALL = PERMISSIONS.map((p) => p.key);
export const ROLES: { key: string; name: string; description: string; rank: number; permissions: string[] }[] = [
  { key: 'super_admin', name: 'Super Administrator', description: 'Unrestricted access to all features', rank: 100, permissions: ALL },
  {
    key: 'regional_admin', name: 'Regional Administrator', description: 'Administers a region: people, competitions, payments and reports', rank: 80,
    permissions: ALL.filter((k) => !['system.manage', 'permissions.manage'].includes(k)),
  },
  {
    key: 'assignor', name: 'Assignor', description: 'Schedules games and assigns officials', rank: 60,
    permissions: ['dashboard.view', 'users.view', 'referees.view', 'referees.private', 'games.view', 'games.manage', 'assignments.view_all', 'assignments.manage',
      'assignments.publish', 'assignments.override', 'availability.view_all', 'competitions.view', 'competitions.manage', 'tournaments.view', 'tournaments.manage',
      'teams.view', 'venues.view', 'payments.view_all', 'payments.manage', 'reports.view_all', 'reports.review', 'reports.sensitive', 'certifications.view_all',
      'messages.send', 'messages.broadcast', 'announcements.view', 'announcements.manage', 'analytics.view', 'documents.view'],
  },
  {
    key: 'league_admin', name: 'League Administrator', description: 'Manages league schedules, teams and venues', rank: 50,
    permissions: ['dashboard.view', 'referees.view', 'games.view', 'games.manage', 'assignments.view_all', 'competitions.view', 'competitions.manage', 'tournaments.view',
      'tournaments.manage', 'teams.view', 'teams.manage', 'venues.view', 'venues.manage', 'reports.view_all', 'messages.send', 'announcements.view', 'analytics.view', 'documents.view'],
  },
  {
    key: 'mentor', name: 'Mentor / Assessor', description: 'Evaluates and develops referees', rank: 40,
    permissions: ['dashboard.view', 'referees.view', 'games.view', 'competitions.view', 'tournaments.view', 'assessments.conduct', 'assessments.view_all',
      'certifications.view_all', 'messages.send', 'announcements.view', 'documents.view'],
  },
  {
    key: 'referee', name: 'Referee', description: 'Match official', rank: 10,
    permissions: ['dashboard.view', 'assignments.self', 'availability.self', 'payments.self', 'reports.submit', 'assessments.self', 'certifications.self',
      'messages.send', 'announcements.view', 'documents.view'],
  },
];

export const GRADES: { key: string; name: string; rank: number; color: string }[] = [
  { key: 'grassroots', name: 'Grassroots Referee', rank: 1, color: '#64748b' },
  { key: 'regional', name: 'Regional Referee', rank: 2, color: '#0ea5e9' },
  { key: 'regional_upgrade', name: 'Regional Upgrade Candidate', rank: 3, color: '#06b6d4' },
  { key: 'national', name: 'National Referee', rank: 4, color: '#2563eb' },
  { key: 'national_upgrade', name: 'National Upgrade Candidate', rank: 5, color: '#4f46e5' },
  { key: 'professional', name: 'Professional Referee', rank: 6, color: '#7c3aed' },
  { key: 'fifa_ar', name: 'FIFA Assistant Referee', rank: 7, color: '#c026d3' },
  { key: 'fifa', name: 'FIFA Referee', rank: 8, color: '#db2777' },
  { key: 'emeritus', name: 'Emeritus Referee', rank: 4, color: '#a16207' },
];

export const POSITIONS = ['REF', 'AR1', 'AR2', '4TH', 'RO', 'VAR', 'AVAR', 'MENTOR', 'ASSESSOR'] as const;
export type Position = (typeof POSITIONS)[number];
export const POSITION_LABELS: Record<string, string> = {
  REF: 'Center Referee', AR1: 'Assistant Referee 1', AR2: 'Assistant Referee 2', '4TH': 'Fourth Official', RO: 'Reserve Official',
  VAR: 'Video Assistant Referee', AVAR: 'Assistant VAR', MENTOR: 'Mentor', ASSESSOR: 'Assessor',
};
export const DEFAULT_FEES: Record<string, number> = { REF: 6500, AR1: 4500, AR2: 4500, '4TH': 3500, RO: 2500, VAR: 12500, AVAR: 9000, MENTOR: 4000, ASSESSOR: 6000 };

export const GAME_STATUSES = ['Draft', 'Scheduled', 'Assigning', 'Partially Assigned', 'Fully Assigned', 'Published', 'Confirmed', 'In Progress', 'Completed', 'Postponed', 'Canceled', 'Abandoned'] as const;
export const PRE_MATCH_STATUSES = ['Scheduled', 'Assigning', 'Partially Assigned', 'Fully Assigned', 'Published', 'Confirmed'];
export const ASSIGNMENT_STATUSES = ['Unassigned', 'Draft', 'Offered', 'Pending', 'Accepted', 'Declined', 'Removed', 'Reassigned', 'Canceled', 'Completed'] as const;
export const FILLED_STATUSES = ['Draft', 'Offered', 'Pending', 'Accepted', 'Completed'];
export const PAYMENT_STATUSES = ['Estimated', 'Pending Match Completion', 'Pending Approval', 'Approved', 'Processing', 'Paid', 'On Hold', 'Disputed', 'Canceled'] as const;
export const AGE_GROUPS = ['U7', 'U8', 'U9', 'U10', 'U11', 'U12', 'U13', 'U14', 'U15', 'U16', 'U17', 'U18', 'U19', 'High School', 'Collegiate', 'Adult Amateur', 'Professional'];

export const ASSESSMENT_CRITERIA: { key: string; label: string }[] = [
  { key: 'positioning', label: 'Positioning' },
  { key: 'movement', label: 'Movement' },
  { key: 'fitness', label: 'Fitness' },
  { key: 'decision_making', label: 'Decision-making' },
  { key: 'foul_recognition', label: 'Foul recognition' },
  { key: 'disciplinary_control', label: 'Disciplinary control' },
  { key: 'communication', label: 'Communication' },
  { key: 'player_management', label: 'Player management' },
  { key: 'teamwork', label: 'Teamwork' },
  { key: 'ar_mechanics', label: 'Assistant referee mechanics' },
  { key: 'offside', label: 'Offside decisions' },
  { key: 'professionalism', label: 'Professionalism' },
  { key: 'match_management', label: 'Match management' },
  { key: 'laws_knowledge', label: 'Knowledge and application of the Laws of the Game' },
];

export const DEFAULT_SETTINGS: Record<string, Record<string, any>> = {
  scheduling: { default_duration_min: 90, default_halftime_min: 15, min_rest_minutes: 30, travel_buffer_minutes: 15, max_games_per_day_default: 4, game_number_prefix: 'RHQ' },
  assignments: { acceptance_deadline_hours: 48, default_positions: ['REF', 'AR1', 'AR2'], allow_release_requests: true, release_cutoff_hours: 24, notify_on_publish: true, reminder_hours_before: 24 },
  reports: { deadline_hours: 24, require_halftime_score: true, sensitive_requires_permission: true },
  notifications: { email_enabled: true, sms_enabled: false, cert_expiry_warn_days: 60, digest_hour: 7 },
  registration: { allow_public_registration: true, require_email_verification: true, require_admin_approval: true, default_role: 'referee', minimum_age: 13 },
  security: { session_ttl_hours: 12, max_failed_logins: 5, lockout_minutes: 15, password_min_length: 8, require_2fa_for_admins: false, rate_limit_per_minute: 600 },
  eligibility: { block_expired_certifications: true, enforce_minimum_age: true, youth_requires_safeguarding: true, adult_competitions_min_age: 18, max_grade_gap_warning: 3 },
  retention: { notifications_days: 180, outbox_days: 90, audit_days: 2555, session_days: 30 },
  integrations: { email_provider: 'simulated', sms_provider: 'simulated', maps_provider: 'openstreetmap', routing_provider: 'estimate', email_from: 'no-reply@refereehq.example' },
  branding: { primary_color: '#2563eb', sidebar_color: '#0b1530', product_name: 'RefereeHQ', show_demo_banner: true },
  cancellation: { compensation_window_hours: 24, compensation_percent: 50 },
  travel: { mileage_rate_cents: 67, reimburse_over_miles: 30 },
  assessments: { scale_max: 10, pass_threshold: 6.8 },
};
