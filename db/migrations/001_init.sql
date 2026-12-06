-- RefereeHQ initial schema
-- Money is stored as integer cents. Timestamps are timestamptz (UTC); the org time zone is applied at display time.

CREATE TABLE organizations (
  id            serial PRIMARY KEY,
  name          text NOT NULL,
  slug          text NOT NULL UNIQUE,
  contact_email text,
  contact_phone text,
  address       text,
  website       text,
  logo_data     text,               -- data URL for uploaded logo (optional)
  timezone      text NOT NULL DEFAULT 'America/Phoenix',
  currency      text NOT NULL DEFAULT 'USD',
  state         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE roles (
  id          serial PRIMARY KEY,
  key         text NOT NULL UNIQUE,
  name        text NOT NULL,
  description text,
  rank        int NOT NULL DEFAULT 0
);

CREATE TABLE permissions (
  id          serial PRIMARY KEY,
  key         text NOT NULL UNIQUE,
  category    text NOT NULL,
  description text NOT NULL
);

CREATE TABLE role_permissions (
  role_id       int NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id int NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE users (
  id                serial PRIMARY KEY,
  org_id            int NOT NULL REFERENCES organizations(id),
  role_id           int NOT NULL REFERENCES roles(id),
  username          text NOT NULL,
  email             text NOT NULL,
  password_hash     text NOT NULL,
  first_name        text NOT NULL,
  last_name         text NOT NULL,
  phone             text,
  city              text,
  state             text,
  timezone          text NOT NULL DEFAULT 'America/Phoenix',
  avatar_color      text NOT NULL DEFAULT '#2563eb',
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','suspended','pending')),
  is_minor          boolean NOT NULL DEFAULT false,
  birth_year        int,
  email_verified_at timestamptz,
  totp_secret       text,
  totp_enabled      boolean NOT NULL DEFAULT false,
  failed_logins     int NOT NULL DEFAULT 0,
  locked_until      timestamptz,
  must_change_password boolean NOT NULL DEFAULT false,
  last_login_at     timestamptz,
  last_activity_at  timestamptz,
  notification_prefs jsonb NOT NULL DEFAULT '{"email":true,"sms":false,"inapp":true,"assignment":true,"reminders":true,"announcements":true}',
  is_demo           boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz
);
CREATE UNIQUE INDEX users_username_uq ON users (lower(username));
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));
CREATE INDEX users_role_idx ON users (role_id);
CREATE INDEX users_status_idx ON users (status);

CREATE TABLE sessions (
  id            text PRIMARY KEY,                 -- sha256 of the session token
  user_id       int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  ip            text,
  user_agent    text,
  mfa_pending   boolean NOT NULL DEFAULT false
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE auth_tokens (
  id          serial PRIMARY KEY,
  token_hash  text NOT NULL UNIQUE,
  user_id     int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('password_reset','email_verify')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE grade_levels (
  key   text PRIMARY KEY,
  name  text NOT NULL UNIQUE,
  rank  int NOT NULL,
  color text NOT NULL DEFAULT '#64748b'
);

CREATE TABLE referee_profiles (
  user_id               int PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  referee_code          text NOT NULL UNIQUE,
  grade                 text NOT NULL REFERENCES grade_levels(key),
  years_experience      int NOT NULL DEFAULT 0,
  preferred_travel_miles int NOT NULL DEFAULT 25,
  max_games_per_day     int NOT NULL DEFAULT 3,
  preferred_positions   text[] NOT NULL DEFAULT '{}',
  preferred_competition_ids int[] NOT NULL DEFAULT '{}',
  preferred_cities      text[] NOT NULL DEFAULT '{}',
  preferred_start_time  time,
  preferred_end_time    time,
  home_lat              double precision,
  home_lng              double precision,
  admin_rating          numeric(3,1),
  admin_notes           text,
  registration_date     date NOT NULL DEFAULT current_date,
  emergency_contact     text,
  bio                   text
);
CREATE INDEX referee_profiles_grade_idx ON referee_profiles (grade);

CREATE TABLE assignor_profiles (
  user_id   int PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  title     text,
  region    text,
  bio       text
);

CREATE TABLE certifications (
  id                   serial PRIMARY KEY,
  user_id              int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  classification       text NOT NULL REFERENCES grade_levels(key),
  cert_number          text NOT NULL,
  issuing_org          text NOT NULL,
  issue_date           date NOT NULL,
  expiration_date      date NOT NULL,
  registration_year    int NOT NULL,
  training_complete    boolean NOT NULL DEFAULT false,
  fitness_status       text NOT NULL DEFAULT 'not_required' CHECK (fitness_status IN ('passed','failed','pending','not_required')),
  background_status    text NOT NULL DEFAULT 'not_required' CHECK (background_status IN ('cleared','pending','expired','not_required')),
  safeguarding_status  text NOT NULL DEFAULT 'not_required' CHECK (safeguarding_status IN ('complete','pending','expired','not_required')),
  upgrade_eligible     boolean NOT NULL DEFAULT false,
  verification_status  text NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','simulated','pending','verified','rejected')),
  manual_status        text CHECK (manual_status IN ('Pending Verification','Suspended','Inactive')),
  is_primary           boolean NOT NULL DEFAULT true,
  notes                text,
  expiry_notified_at   timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cert_number)
);
CREATE INDEX certifications_user_idx ON certifications (user_id);
CREATE INDEX certifications_exp_idx ON certifications (expiration_date);

-- Effective certification status, computed from dates + manual status
CREATE FUNCTION cert_status(manual text, exp date, ref date DEFAULT current_date, warn_days int DEFAULT 60)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN manual IS NOT NULL THEN manual
    WHEN exp < ref THEN 'Expired'
    WHEN exp < ref + warn_days THEN 'Expiring Soon'
    ELSE 'Active' END
$$;

CREATE TABLE seasons (
  id         serial PRIMARY KEY,
  org_id     int NOT NULL REFERENCES organizations(id),
  name       text NOT NULL,
  start_date date NOT NULL,
  end_date   date NOT NULL,
  UNIQUE (org_id, name)
);

CREATE TABLE competitions (
  id                  serial PRIMARY KEY,
  org_id              int NOT NULL REFERENCES organizations(id),
  season_id           int REFERENCES seasons(id),
  name                text NOT NULL,
  short_name          text NOT NULL,
  category            text NOT NULL,
  level               text NOT NULL CHECK (level IN ('recreational','competitive','elite_youth','high_school','collegiate','adult','professional','showcase')),
  color               text NOT NULL DEFAULT '#2563eb',
  icon                text NOT NULL DEFAULT 'trophy',
  description         text,
  admin_user_id       int REFERENCES users(id),
  assignor_user_id    int REFERENCES users(id),
  match_rules         text,
  scheduling_rules    text,
  default_duration_min int NOT NULL DEFAULT 90,
  default_halftime_min int NOT NULL DEFAULT 15,
  min_referee_age     int NOT NULL DEFAULT 0,
  requires_background boolean NOT NULL DEFAULT false,
  requires_safeguarding boolean NOT NULL DEFAULT false,
  requires_fitness    boolean NOT NULL DEFAULT false,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','archived')),
  is_simulated        boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

CREATE TABLE competition_positions (
  competition_id  int NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  position        text NOT NULL CHECK (position IN ('REF','AR1','AR2','4TH','RO','VAR','AVAR','MENTOR','ASSESSOR')),
  required        boolean NOT NULL DEFAULT true,
  min_grade_rank  int NOT NULL DEFAULT 1,
  PRIMARY KEY (competition_id, position)
);

CREATE TABLE fee_schedules (
  id              serial PRIMARY KEY,
  competition_id  int REFERENCES competitions(id) ON DELETE CASCADE,   -- NULL = organization default
  position        text NOT NULL,
  fee_cents       int NOT NULL CHECK (fee_cents >= 0),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX fee_schedules_uq ON fee_schedules (coalesce(competition_id, 0), position);

CREATE TABLE divisions (
  id              serial PRIMARY KEY,
  competition_id  int NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  name            text NOT NULL,
  age_group       text NOT NULL,
  gender          text NOT NULL CHECK (gender IN ('Boys','Girls','Men','Women','Coed')),
  UNIQUE (competition_id, name)
);

CREATE TABLE teams (
  id          serial PRIMARY KEY,
  org_id      int NOT NULL REFERENCES organizations(id),
  name        text NOT NULL,
  club_name   text NOT NULL,
  age_group   text NOT NULL,
  gender      text NOT NULL,
  city        text,
  state       text,
  coach_name  text,
  contact_email text,
  color       text NOT NULL DEFAULT '#334155',
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);
CREATE INDEX teams_club_idx ON teams (club_name);

CREATE TABLE competition_teams (
  competition_id int NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  team_id        int NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  PRIMARY KEY (competition_id, team_id)
);

CREATE TABLE referee_conflicts (
  id          serial PRIMARY KEY,
  referee_id  int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  club_name   text,
  team_id     int REFERENCES teams(id) ON DELETE CASCADE,
  reason      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (club_name IS NOT NULL OR team_id IS NOT NULL)
);
CREATE INDEX referee_conflicts_ref_idx ON referee_conflicts (referee_id);

CREATE TABLE venues (
  id              serial PRIMARY KEY,
  org_id          int NOT NULL REFERENCES organizations(id),
  name            text NOT NULL,
  address         text NOT NULL,
  city            text NOT NULL,
  state           text NOT NULL,
  postal_code     text,
  lat             double precision,
  lng             double precision,
  parking_info    text,
  checkin_location text,
  facilities      text,
  instructions    text,
  contact_name    text,
  contact_phone   text,
  contact_email   text,
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

CREATE TABLE fields (
  id        serial PRIMARY KEY,
  venue_id  int NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  name      text NOT NULL,
  number    text NOT NULL,
  surface   text NOT NULL DEFAULT 'Natural Grass' CHECK (surface IN ('Natural Grass','Artificial Turf','Hybrid','Indoor')),
  size      text,
  has_lights boolean NOT NULL DEFAULT false,
  status    text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  UNIQUE (venue_id, number)
);

CREATE TABLE tournaments (
  id              serial PRIMARY KEY,
  org_id          int NOT NULL REFERENCES organizations(id),
  competition_id  int REFERENCES competitions(id),
  name            text NOT NULL,
  format          text NOT NULL DEFAULT 'Group + Knockout',
  start_date      date NOT NULL,
  end_date        date NOT NULL,
  status          text NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming','in_progress','completed','canceled')),
  director_name   text,
  description     text,
  bonus_cents     int NOT NULL DEFAULT 0,
  age_divisions   text[] NOT NULL DEFAULT '{}',
  is_simulated    boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

CREATE TABLE tournament_rounds (
  id             serial PRIMARY KEY,
  tournament_id  int NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  name           text NOT NULL,
  stage          text NOT NULL CHECK (stage IN ('group','round_robin','knockout','quarterfinal','semifinal','final','consolation','showcase')),
  sort_order     int NOT NULL DEFAULT 0,
  UNIQUE (tournament_id, name)
);

CREATE TABLE games (
  id                 serial PRIMARY KEY,
  org_id             int NOT NULL REFERENCES organizations(id),
  game_number        text NOT NULL UNIQUE,
  external_id        text,
  competition_id     int NOT NULL REFERENCES competitions(id),
  tournament_id      int REFERENCES tournaments(id),
  round_id           int REFERENCES tournament_rounds(id),
  division_id        int REFERENCES divisions(id),
  age_group          text NOT NULL,
  gender             text NOT NULL,
  home_team_id       int NOT NULL REFERENCES teams(id),
  away_team_id       int NOT NULL REFERENCES teams(id),
  starts_at          timestamptz NOT NULL,
  duration_min       int NOT NULL DEFAULT 90 CHECK (duration_min BETWEEN 10 AND 240),
  halftime_min       int NOT NULL DEFAULT 15 CHECK (halftime_min BETWEEN 0 AND 60),
  venue_id           int NOT NULL REFERENCES venues(id),
  field_id           int REFERENCES fields(id),
  status             text NOT NULL DEFAULT 'Scheduled' CHECK (status IN ('Draft','Scheduled','Assigning','Partially Assigned','Fully Assigned','Published','Confirmed','In Progress','Completed','Postponed','Canceled','Abandoned')),
  assignor_id        int REFERENCES users(id),
  notes              text,
  special_instructions text,
  home_score         int,
  away_score         int,
  is_priority        boolean NOT NULL DEFAULT false,
  is_playoff         boolean NOT NULL DEFAULT false,
  travel_cents       int NOT NULL DEFAULT 0,
  canceled_at        timestamptz,
  cancel_reason      text,
  archived_at        timestamptz,
  created_by         int REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (home_team_id <> away_team_id)
);
CREATE INDEX games_starts_idx ON games (starts_at);
CREATE INDEX games_comp_idx ON games (competition_id, starts_at);
CREATE INDEX games_venue_idx ON games (venue_id, starts_at);
CREATE INDEX games_tourn_idx ON games (tournament_id);
CREATE INDEX games_status_idx ON games (status);

CREATE TABLE auto_assign_batches (
  id          serial PRIMARY KEY,
  created_by  int NOT NULL REFERENCES users(id),
  scope       text NOT NULL,
  scope_label text NOT NULL,
  options     jsonb NOT NULL DEFAULT '{}',
  prior_state jsonb NOT NULL DEFAULT '[]',
  assigned_count int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  undone_at   timestamptz,
  undone_by   int REFERENCES users(id)
);

CREATE TABLE assignments (
  id               serial PRIMARY KEY,
  game_id          int NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  position         text NOT NULL CHECK (position IN ('REF','AR1','AR2','4TH','RO','VAR','AVAR','MENTOR','ASSESSOR')),
  referee_id       int REFERENCES users(id),
  status           text NOT NULL DEFAULT 'Unassigned' CHECK (status IN ('Unassigned','Draft','Offered','Pending','Accepted','Declined','Removed','Reassigned','Canceled','Completed')),
  fee_cents        int NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),
  travel_cents     int NOT NULL DEFAULT 0 CHECK (travel_cents >= 0),
  published        boolean NOT NULL DEFAULT false,
  published_at     timestamptz,
  responded_at     timestamptz,
  decline_reason   text,
  release_requested boolean NOT NULL DEFAULT false,
  release_reason   text,
  override_reason  text,
  auto_batch_id    int REFERENCES auto_assign_batches(id),
  suitability      int,
  assigned_by      int REFERENCES users(id),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (game_id, position),
  CHECK (referee_id IS NOT NULL OR status IN ('Unassigned','Canceled'))
);
CREATE INDEX assignments_ref_idx ON assignments (referee_id, status);
CREATE INDEX assignments_status_idx ON assignments (status);
-- one official may hold only one active position per match
CREATE UNIQUE INDEX assignments_one_pos_per_game ON assignments (game_id, referee_id)
  WHERE referee_id IS NOT NULL AND status NOT IN ('Declined','Removed','Reassigned','Canceled');

CREATE TABLE assignment_responses (
  id             serial PRIMARY KEY,
  assignment_id  int NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  referee_id     int REFERENCES users(id),
  action         text NOT NULL,
  reason         text,
  actor_id       int REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assignment_responses_asg_idx ON assignment_responses (assignment_id);
CREATE INDEX assignment_responses_ref_idx ON assignment_responses (referee_id);

CREATE TABLE availability (
  id          serial PRIMARY KEY,
  user_id     int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('recurring','date','vacation')),
  weekday     int CHECK (weekday BETWEEN 0 AND 6),
  date        date,
  end_date    date,
  start_time  time,
  end_time    time,
  status      text NOT NULL CHECK (status IN ('available','unavailable')),
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'recurring' AND weekday IS NOT NULL) OR (kind = 'date' AND date IS NOT NULL) OR (kind = 'vacation' AND date IS NOT NULL AND end_date IS NOT NULL))
);
CREATE INDEX availability_user_idx ON availability (user_id);
CREATE INDEX availability_date_idx ON availability (date);

CREATE TABLE conflicts (
  id              serial PRIMARY KEY,
  game_id         int REFERENCES games(id) ON DELETE CASCADE,
  assignment_id   int REFERENCES assignments(id) ON DELETE SET NULL,
  referee_id      int REFERENCES users(id),
  type            text NOT NULL,
  severity        text NOT NULL CHECK (severity IN ('hard','warning')),
  message         text NOT NULL,
  overridden_by   int REFERENCES users(id),
  override_reason text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conflicts_game_idx ON conflicts (game_id);

CREATE TABLE payment_batches (
  id            serial PRIMARY KEY,
  name          text NOT NULL,
  status        text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Approved','Processing','Paid','Canceled')),
  created_by    int REFERENCES users(id),
  approved_by   int REFERENCES users(id),
  approved_at   timestamptz,
  paid_at       timestamptz,
  external_ref  text,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payments (
  id             serial PRIMARY KEY,
  referee_id     int NOT NULL REFERENCES users(id),
  assignment_id  int REFERENCES assignments(id) ON DELETE SET NULL,
  game_id        int REFERENCES games(id) ON DELETE SET NULL,
  kind           text NOT NULL CHECK (kind IN ('match_fee','travel','mileage','tournament_bonus','cancellation','adjustment')),
  position       text,
  amount_cents   int NOT NULL,
  status         text NOT NULL DEFAULT 'Pending Approval' CHECK (status IN ('Estimated','Pending Match Completion','Pending Approval','Approved','Processing','Paid','On Hold','Disputed','Canceled')),
  batch_id       int REFERENCES payment_batches(id) ON DELETE SET NULL,
  external_ref   text,
  description    text,
  adjustment_reason text,
  dispute_reason text,
  approved_by    int REFERENCES users(id),
  approved_at    timestamptz,
  paid_at        timestamptz,
  is_simulated   boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_ref_idx ON payments (referee_id, status);
CREATE INDEX payments_status_idx ON payments (status);
CREATE INDEX payments_batch_idx ON payments (batch_id);
CREATE UNIQUE INDEX payments_asg_kind_uq ON payments (assignment_id, kind) WHERE assignment_id IS NOT NULL AND kind IN ('match_fee','travel','tournament_bonus','cancellation') AND status <> 'Canceled';

CREATE TABLE match_reports (
  id               serial PRIMARY KEY,
  game_id          int NOT NULL UNIQUE REFERENCES games(id) ON DELETE CASCADE,
  referee_id       int NOT NULL REFERENCES users(id),
  status           text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Submitted','Approved','Correction Requested','Returned')),
  home_score       int,
  away_score       int,
  ht_home_score    int,
  ht_away_score    int,
  completion_status text NOT NULL DEFAULT 'Completed' CHECK (completion_status IN ('Completed','Abandoned','Postponed','Weather Interrupted','Terminated Early')),
  duration_played  int,
  weather          text,
  weather_interruption text,
  team_incidents   text,
  admin_issues     text,
  injury_notes     text,
  misconduct_notes text,
  comments         text,
  has_sensitive    boolean NOT NULL DEFAULT false,
  due_at           timestamptz NOT NULL,
  submitted_at     timestamptz,
  reviewed_by      int REFERENCES users(id),
  reviewed_at      timestamptz,
  review_notes     text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX match_reports_status_idx ON match_reports (status);
CREATE INDEX match_reports_ref_idx ON match_reports (referee_id);

CREATE TABLE match_report_cards (
  id         serial PRIMARY KEY,
  report_id  int NOT NULL REFERENCES match_reports(id) ON DELETE CASCADE,
  team_side  text NOT NULL CHECK (team_side IN ('home','away','bench')),
  card       text NOT NULL CHECK (card IN ('yellow','second_yellow','red')),
  player     text NOT NULL,
  minute     int,
  reason     text NOT NULL
);

CREATE TABLE assessments (
  id                 serial PRIMARY KEY,
  referee_id         int NOT NULL REFERENCES users(id),
  assessor_id        int NOT NULL REFERENCES users(id),
  game_id            int REFERENCES games(id) ON DELETE SET NULL,
  status             text NOT NULL DEFAULT 'Assigned' CHECK (status IN ('Assigned','Draft','Submitted','Acknowledged')),
  assessment_type    text NOT NULL DEFAULT 'Formal Assessment' CHECK (assessment_type IN ('Formal Assessment','Mentoring Session','Upgrade Assessment','Fitness Review')),
  scores             jsonb NOT NULL DEFAULT '{}',
  overall_score      numeric(4,1),
  result             text CHECK (result IN ('Exceeds Expectations','Meets Expectations','Needs Improvement','Below Standard','Recommend Upgrade')),
  strengths          text,
  improvements       text,
  recommendations    text,
  training_recommended text,
  confidential_notes text,
  follow_up_date     date,
  due_date           date,
  submitted_at       timestamptz,
  created_by         int REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assessments_ref_idx ON assessments (referee_id);
CREATE INDEX assessments_assessor_idx ON assessments (assessor_id);

CREATE TABLE notifications (
  id          serial PRIMARY KEY,
  user_id     int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        text NOT NULL,
  title       text NOT NULL,
  body        text,
  link        text,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, read_at, created_at DESC);

CREATE TABLE message_threads (
  id          serial PRIMARY KEY,
  subject     text NOT NULL,
  kind        text NOT NULL DEFAULT 'direct' CHECK (kind IN ('direct','group','crew','tournament','competition','organization','reminder','weather','venue','emergency','support')),
  game_id     int REFERENCES games(id) ON DELETE SET NULL,
  tournament_id int REFERENCES tournaments(id) ON DELETE SET NULL,
  competition_id int REFERENCES competitions(id) ON DELETE SET NULL,
  safeguarding_copy boolean NOT NULL DEFAULT false,
  created_by  int NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE thread_participants (
  thread_id   int NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
  user_id     int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at timestamptz,
  archived    boolean NOT NULL DEFAULT false,
  PRIMARY KEY (thread_id, user_id)
);
CREATE INDEX thread_participants_user_idx ON thread_participants (user_id);

CREATE TABLE messages (
  id          serial PRIMARY KEY,
  thread_id   int NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
  sender_id   int NOT NULL REFERENCES users(id),
  body        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_thread_idx ON messages (thread_id, created_at);

CREATE TABLE outbox (
  id          serial PRIMARY KEY,
  channel     text NOT NULL CHECK (channel IN ('email','sms')),
  user_id     int REFERENCES users(id) ON DELETE SET NULL,
  to_address  text NOT NULL,
  subject     text,
  body        text NOT NULL,
  status      text NOT NULL DEFAULT 'simulated' CHECK (status IN ('simulated','queued','sent','failed','suppressed')),
  provider    text NOT NULL DEFAULT 'simulated',
  error       text,
  related     text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz
);
CREATE INDEX outbox_created_idx ON outbox (created_at DESC);

CREATE TABLE announcements (
  id             serial PRIMARY KEY,
  org_id         int NOT NULL REFERENCES organizations(id),
  title          text NOT NULL,
  body           text NOT NULL,
  audience       text NOT NULL DEFAULT 'all' CHECK (audience IN ('all','referees','staff','competition','tournament')),
  competition_id int REFERENCES competitions(id) ON DELETE SET NULL,
  tournament_id  int REFERENCES tournaments(id) ON DELETE SET NULL,
  priority       text NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','high','urgent')),
  pinned         boolean NOT NULL DEFAULT false,
  author_id      int NOT NULL REFERENCES users(id),
  published_at   timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE championship_appointments (
  id             serial PRIMARY KEY,
  game_id        int NOT NULL UNIQUE REFERENCES games(id) ON DELETE CASCADE,
  title          text NOT NULL,
  notes          text,
  published_by   int NOT NULL REFERENCES users(id),
  published_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE documents (
  id           serial PRIMARY KEY,
  org_id       int NOT NULL REFERENCES organizations(id),
  title        text NOT NULL,
  category     text NOT NULL DEFAULT 'General',
  description  text,
  file_name    text NOT NULL,
  mime_type    text NOT NULL,
  size_bytes   int NOT NULL,
  content      bytea NOT NULL,
  visibility   text NOT NULL DEFAULT 'all' CHECK (visibility IN ('all','staff','admins','owner')),
  owner_user_id int REFERENCES users(id) ON DELETE CASCADE,
  uploaded_by  int NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE activity_events (
  id          serial PRIMARY KEY,
  type        text NOT NULL,
  actor_id    int REFERENCES users(id) ON DELETE SET NULL,
  message     text NOT NULL,
  link        text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_events_created_idx ON activity_events (created_at DESC);

CREATE TABLE audit_logs (
  id           bigserial PRIMARY KEY,
  actor_id     int REFERENCES users(id),
  actor_name   text,
  action       text NOT NULL,
  entity_type  text NOT NULL,
  entity_id    text,
  summary      text NOT NULL,
  before_value jsonb,
  after_value  jsonb,
  reason       text,
  ip           text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity_type, entity_id);
CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_id);

-- Audit records are append-only: block UPDATE and DELETE at the database level.
CREATE FUNCTION audit_logs_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs are append-only';
END $$;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();

CREATE TABLE system_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_by  int REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
