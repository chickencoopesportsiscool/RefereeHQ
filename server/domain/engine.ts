/**
 * Assignment engine: eligibility/conflict evaluation and suitability scoring.
 * Pure functions (no I/O) so they are unit-testable and reusable by manual assigning,
 * the candidate picker, and the automatic assigner.
 */
import { zonedParts, minutesOfDay } from '../lib/time.ts';
import { haversineMiles, estimateTravelMinutes } from '../lib/formats.ts';

export interface EngineGame {
  id: number;
  start: number;          // epoch ms
  end: number;            // epoch ms (kickoff + duration + halftime)
  venue_id: number;
  lat: number | null;
  lng: number | null;
  city: string | null;
  competition_id: number;
  comp_level: string;
  min_referee_age: number;
  requires_background: boolean;
  requires_safeguarding: boolean;
  requires_fitness: boolean;
  age_group: string;
  home_team_id: number;
  away_team_id: number;
  home_club: string;
  away_club: string;
  is_priority: boolean;
  is_playoff: boolean;
  positions: Record<string, { min_grade_rank: number; required: boolean }>;
}

export interface AvailRule {
  kind: 'recurring' | 'date' | 'vacation';
  weekday: number | null;
  date: string | null;
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;
  status: 'available' | 'unavailable';
}

export interface EngineOfficial {
  id: number;
  name: string;
  role: string;                     // 'referee' | 'mentor'
  status: string;                   // account status
  grade: string | null;
  grade_name: string | null;
  grade_rank: number;
  years_experience: number;
  birth_year: number | null;
  is_minor: boolean;
  home_lat: number | null;
  home_lng: number | null;
  city: string | null;
  preferred_travel_miles: number;
  max_games_per_day: number;
  preferred_positions: string[];
  preferred_competition_ids: number[];
  preferred_cities: string[];
  admin_rating: number | null;
  avg_assessment: number | null;     // 0-10
  position_counts: Record<string, number>;
  total_games: number;
  cert: null | {
    status: string;                  // effective status
    expiration_date: string;
    background_status: string;
    safeguarding_status: string;
    fitness_status: string;
  };
  conflicts: { club_name: string | null; team_id: number | null; reason: string }[];
  availability: AvailRule[];
}

export interface Booking { game_id: number; position: string; start: number; end: number; venue_id: number; lat: number | null; lng: number | null; label?: string }

export interface EngineSettings {
  tz: string;
  min_rest_minutes: number;
  travel_buffer_minutes: number;
  block_expired_certifications: boolean;
  enforce_minimum_age: boolean;
  youth_requires_safeguarding: boolean;
  adult_competitions_min_age: number;
}

export type Severity = 'hard' | 'warning';
export interface Issue { type: string; severity: Severity; message: string }

export interface Evaluation {
  hard: Issue[];
  warnings: Issue[];
  availability: 'available' | 'unavailable' | 'unknown';
  distanceMiles: number | null;
  travelMinutes: number | null;
  sameDayCount: number;
}

const ADULT_LEVELS = new Set(['adult', 'professional', 'collegiate']);
const YOUTH_AGE = /^U\d+$|High School/;
export const MENTOR_POSITIONS = new Set(['MENTOR', 'ASSESSOR']);

export function availabilityFor(rules: AvailRule[], game: { start: number; end: number }, tz: string): 'available' | 'unavailable' | 'unknown' {
  if (!rules.length) return 'unknown';
  const s = zonedParts(new Date(game.start), tz);
  const e = zonedParts(new Date(game.end), tz);
  const gStart = minutesOfDay(s.time);
  const gEnd = e.date === s.date ? minutesOfDay(e.time) : 24 * 60;
  const date = s.date;
  for (const r of rules) {
    if (r.kind === 'vacation' && r.date && r.end_date && date >= r.date && date <= r.end_date) return 'unavailable';
  }
  const dated = rules.filter((r) => r.kind === 'date' && r.date === date);
  const applicable = dated.length ? dated : rules.filter((r) => r.kind === 'recurring' && r.weekday === s.weekday);
  if (!applicable.length) return 'unknown';
  const overlaps = (r: AvailRule) => {
    if (!r.start_time || !r.end_time) return true;
    return minutesOfDay(r.start_time) < gEnd && minutesOfDay(r.end_time) > gStart;
  };
  const covers = (r: AvailRule) => {
    if (!r.start_time || !r.end_time) return true;
    return minutesOfDay(r.start_time) <= gStart && minutesOfDay(r.end_time) >= gEnd;
  };
  if (applicable.some((r) => r.status === 'unavailable' && overlaps(r))) return 'unavailable';
  if (applicable.some((r) => r.status === 'available' && covers(r))) return 'available';
  if (applicable.some((r) => r.status === 'available')) return 'unavailable'; // partial-day availability that excludes this window
  return 'unknown';
}

export function evaluate(o: EngineOfficial, g: EngineGame, position: string, bookings: Booking[], st: EngineSettings): Evaluation {
  const hard: Issue[] = [];
  const warnings: Issue[] = [];
  const add = (severity: Severity, type: string, message: string) => (severity === 'hard' ? hard : warnings).push({ type, severity, message });
  const gameDate = zonedParts(new Date(g.start), st.tz).date;
  const isMentorPos = MENTOR_POSITIONS.has(position);

  if (o.status !== 'active') add('hard', 'account_status', `Account is ${o.status}; ${o.status === 'suspended' ? 'suspended officials cannot be assigned' : 'only active accounts can be assigned'}.`);
  if (isMentorPos && o.role !== 'mentor' && o.grade_rank < 4) add('hard', 'position_qualification', 'Mentor/assessor positions require a mentor account or National-level classification.');
  if (!isMentorPos && o.role === 'mentor') add('hard', 'position_qualification', 'Mentor accounts can only fill mentor or assessor positions.');

  if (o.role !== 'mentor') {
    if (!o.cert) add('hard', 'certification_missing', 'No certification on file.');
    else {
      if (o.cert.status === 'Suspended' || o.cert.status === 'Inactive') add('hard', 'certification_suspended', `Certification is ${o.cert.status.toLowerCase()}.`);
      else if (o.cert.expiration_date < gameDate) {
        if (st.block_expired_certifications) add('hard', 'certification_expired', `Certification expires ${o.cert.expiration_date}, before this match.`);
        else add('warning', 'certification_expired', `Certification expires ${o.cert.expiration_date}, before this match.`);
      } else if (o.cert.status === 'Pending Verification') add('warning', 'certification_pending', 'Certification is pending verification.');
      if (g.requires_background && o.cert.background_status !== 'cleared') add('hard', 'background_check', 'Competition requires a cleared background screening.');
      const needsSafeguarding = g.requires_safeguarding || (st.youth_requires_safeguarding && YOUTH_AGE.test(g.age_group) && !o.is_minor);
      if (needsSafeguarding && o.cert.safeguarding_status !== 'complete') add('hard', 'safeguarding', 'Safeguarding training must be complete for this competition.');
      if (g.requires_fitness && o.cert.fitness_status !== 'passed') add('warning', 'fitness', 'Competition expects a passed fitness test.');
    }
  }

  if (st.enforce_minimum_age) {
    const age = o.birth_year ? new Date(g.start).getUTCFullYear() - o.birth_year : null;
    const minAge = Math.max(g.min_referee_age || 0, ADULT_LEVELS.has(g.comp_level) ? st.adult_competitions_min_age : 0);
    if (minAge > 0 && (o.is_minor || (age !== null && age < minAge))) add('hard', 'age_eligibility', `Competition requires officials aged ${minAge}+.`);
  }

  const req = g.positions[position];
  if (req && !isMentorPos && o.grade_rank < req.min_grade_rank) {
    add('warning', 'grade_level', `${o.grade_name ?? 'Classification'} is below the minimum required for ${position} in this competition.`);
  }

  for (const c of o.conflicts) {
    const clubHit = c.club_name && [g.home_club, g.away_club].some((x) => x && x.toLowerCase() === c.club_name!.toLowerCase());
    const teamHit = c.team_id && (c.team_id === g.home_team_id || c.team_id === g.away_team_id);
    if (clubHit || teamHit) add('hard', 'declared_conflict', `Declared conflict of interest: ${c.club_name ?? 'team'} (${c.reason}).`);
  }

  // Schedule-based checks
  let sameDay = 0;
  for (const b of bookings) {
    if (b.game_id === g.id) {
      if (b.position === position) add('hard', 'duplicate_assignment', 'Already assigned to this position.');
      else add('hard', 'multiple_positions', `Already assigned as ${b.position} in this match.`);
      continue;
    }
    if (zonedParts(new Date(b.start), st.tz).date === gameDate) sameDay++;
    if (b.start < g.end && b.end > g.start) {
      add('hard', 'overlap', `Overlaps another assignment${b.label ? ` (${b.label})` : ''}.`);
      continue;
    }
    const gap = b.end <= g.start ? (g.start - b.end) / 60000 : (b.start - g.end) / 60000;
    if (gap < 12 * 60) {
      let travel = 0;
      if (b.venue_id !== g.venue_id && b.lat != null && b.lng != null && g.lat != null && g.lng != null) {
        travel = estimateTravelMinutes(haversineMiles(b.lat, b.lng, g.lat, g.lng)) + st.travel_buffer_minutes;
      }
      if (travel > 0 && gap < travel) add('warning', 'travel_time', `Only ${Math.round(gap)} min between matches; estimated travel needs ${travel} min.`);
      else if (gap < st.min_rest_minutes) add('warning', 'rest_period', `Only ${Math.round(gap)} min rest between matches (minimum ${st.min_rest_minutes}).`);
    }
  }
  if (sameDay >= o.max_games_per_day) add('warning', 'daily_workload', `Already has ${sameDay} match(es) that day (maximum ${o.max_games_per_day}).`);

  const availability = availabilityFor(o.availability, g, st.tz);
  if (availability === 'unavailable') add('warning', 'unavailable', 'Official has marked themselves unavailable for this time.');

  let distanceMiles: number | null = null;
  let travelMinutes: number | null = null;
  if (o.home_lat != null && o.home_lng != null && g.lat != null && g.lng != null) {
    distanceMiles = Math.round(haversineMiles(o.home_lat, o.home_lng, g.lat, g.lng) * 10) / 10;
    travelMinutes = estimateTravelMinutes(distanceMiles);
  }
  return { hard, warnings, availability, distanceMiles, travelMinutes, sameDayCount: sameDay };
}

export interface ScoreItem { label: string; points: number; max: number; note: string }
export interface Score { score: number; breakdown: ScoreItem[] }

export function score(o: EngineOfficial, g: EngineGame, position: string, ev: Evaluation, weekLoad: number): Score {
  const items: ScoreItem[] = [];
  const isMentorPos = MENTOR_POSITIONS.has(position);
  const minRank = g.positions[position]?.min_grade_rank ?? 1;

  // 1. Qualification fit (25)
  let q = 0, qNote = '';
  if (isMentorPos) { q = o.role === 'mentor' ? 25 : 18; qNote = o.role === 'mentor' ? 'Mentor/assessor account' : 'Senior official'; }
  else {
    const d = o.grade_rank - minRank;
    if (d < 0) { q = 0; qNote = 'Below required classification'; }
    else if (g.is_playoff || g.is_priority) { q = d === 0 ? 18 : 25; qNote = d === 0 ? 'Meets minimum (priority match)' : 'Above minimum for a priority match'; }
    else if (d === 0) { q = 20; qNote = 'Meets minimum classification'; }
    else if (d === 1) { q = 25; qNote = 'Ideal classification for this level'; }
    else if (d === 2) { q = 22; qNote = 'Comfortably above minimum'; }
    else { q = 16; qNote = 'Over-qualified; may be better used on higher-level matches'; }
  }
  items.push({ label: 'Qualification fit', points: q, max: 25, note: qNote });

  // 2. Availability (15)
  const a = ev.availability === 'available' ? 15 : ev.availability === 'unknown' ? 8 : 0;
  items.push({ label: 'Availability', points: a, max: 15, note: ev.availability === 'available' ? 'Marked available' : ev.availability === 'unknown' ? 'No availability submitted' : 'Marked unavailable' });

  // 3. Proximity (15)
  let p = 8, pNote = 'Distance unknown';
  if (ev.distanceMiles != null) {
    const pref = Math.max(5, o.preferred_travel_miles);
    if (ev.distanceMiles <= pref * 0.5) p = 15; else if (ev.distanceMiles <= pref) p = 11; else if (ev.distanceMiles <= pref * 1.5) p = 5; else p = 0;
    pNote = `${ev.distanceMiles} mi (est. ${ev.travelMinutes} min); prefers ≤ ${o.preferred_travel_miles} mi`;
  }
  items.push({ label: 'Proximity', points: p, max: 15, note: pNote });

  // 4. Experience (15)
  const posCount = o.position_counts[position] ?? 0;
  const e1 = Math.round((Math.min(o.years_experience, 15) / 15) * 8);
  const e2 = Math.round((Math.min(posCount, 30) / 30) * 7);
  items.push({ label: 'Experience', points: e1 + e2, max: 15, note: `${o.years_experience} yrs; ${posCount} prior ${position} assignments` });

  // 5. Evaluations (10)
  const parts: number[] = [];
  if (o.avg_assessment != null) parts.push(o.avg_assessment / 10);
  if (o.admin_rating != null) parts.push(o.admin_rating / 5);
  const ev10 = parts.length ? Math.round((parts.reduce((x, y) => x + y, 0) / parts.length) * 10) : 5;
  items.push({ label: 'Evaluations', points: ev10, max: 10, note: parts.length ? `Avg assessment ${o.avg_assessment ?? '—'}/10, admin rating ${o.admin_rating ?? '—'}/5` : 'No evaluations yet (neutral)' });

  // 6. Preferences (10)
  let pr = 0; const pn: string[] = [];
  if (o.preferred_positions.includes(position)) { pr += 4; pn.push('preferred position'); }
  if (o.preferred_competition_ids.includes(g.competition_id)) { pr += 4; pn.push('preferred competition'); }
  if (g.city && o.preferred_cities.some((c) => c.toLowerCase() === g.city!.toLowerCase())) { pr += 2; pn.push('preferred location'); }
  items.push({ label: 'Preferences', points: pr, max: 10, note: pn.length ? pn.join(', ') : 'No matching preferences' });

  // 7. Workload balance (10)
  const w = weekLoad <= 0 ? 10 : weekLoad === 1 ? 8 : weekLoad === 2 ? 6 : weekLoad === 3 ? 4 : 2;
  items.push({ label: 'Workload balance', points: w, max: 10, note: `${weekLoad} other assignment(s) this week` });

  let total = items.reduce((s, i) => s + i.points, 0);
  // Development opportunity bonus
  if (!isMentorPos && (o.grade === 'regional_upgrade' || o.grade === 'national_upgrade') && position === 'REF' && o.grade_rank >= minRank) {
    items.push({ label: 'Development opportunity', points: 5, max: 5, note: 'Upgrade candidate gains center-referee experience' });
    total += 5;
  }
  // Warnings reduce the score but never make an ineligible official eligible
  if (ev.warnings.length) {
    const pen = Math.min(30, ev.warnings.length * 10);
    items.push({ label: 'Conflict warnings', points: -pen, max: 0, note: ev.warnings.map((x) => x.type).join(', ') });
    total -= pen;
  }
  if (ev.hard.length) total = 0;
  return { score: Math.max(0, Math.min(100, total)), breakdown: items };
}

/** Number of other active assignments within ±3.5 days of the match (a rolling week). */
export function weekLoadOf(bookings: Booking[], g: { id: number; start: number }): number {
  const half = 3.5 * 86400000;
  return bookings.filter((b) => b.game_id !== g.id && Math.abs(b.start - g.start) < half).length;
}

export const POSITION_ORDER = ['REF', 'AR1', 'AR2', '4TH', 'VAR', 'AVAR', 'RO', 'ASSESSOR', 'MENTOR'];

export interface Proposal { game_id: number; position: string; official_id: number; official_name: string; score: number; breakdown: ScoreItem[] }
export interface Unfilled { game_id: number; position: string; reason: string }

/**
 * Greedy automatic assigner. Hard restrictions and warnings both exclude a candidate:
 * automatic assignment only proposes officials with zero conflicts. Processes priority/playoff
 * matches first, then chronologically; positions in seniority order.
 */
export function autoAssign(
  games: EngineGame[],
  openPositions: { game_id: number; position: string }[],
  officials: EngineOfficial[],
  bookings: Map<number, Booking[]>,
  st: EngineSettings,
): { proposals: Proposal[]; unfilled: Unfilled[] } {
  const byGame = new Map(games.map((g) => [g.id, g]));
  const sorted = [...openPositions].sort((a, b) => {
    const ga = byGame.get(a.game_id)!, gb = byGame.get(b.game_id)!;
    const pa = ga.is_playoff || ga.is_priority ? 0 : 1, pb = gb.is_playoff || gb.is_priority ? 0 : 1;
    if (pa !== pb) return pa - pb;
    if (ga.start !== gb.start) return ga.start - gb.start;
    return POSITION_ORDER.indexOf(a.position) - POSITION_ORDER.indexOf(b.position);
  });
  const proposals: Proposal[] = [];
  const unfilled: Unfilled[] = [];
  for (const slot of sorted) {
    const g = byGame.get(slot.game_id);
    if (!g) continue;
    let best: { o: EngineOfficial; s: Score } | null = null;
    let reasons = new Map<string, number>();
    for (const o of officials) {
      const ev = evaluate(o, g, slot.position, bookings.get(o.id) ?? [], st);
      if (ev.hard.length || ev.warnings.length || ev.availability === 'unavailable') {
        const t = (ev.hard[0] ?? ev.warnings[0])?.type ?? 'unavailable';
        reasons.set(t, (reasons.get(t) ?? 0) + 1);
        continue;
      }
      const s = score(o, g, slot.position, ev, weekLoadOf(bookings.get(o.id) ?? [], g));
      if (!best || s.score > best.s.score || (s.score === best.s.score && o.id < best.o.id)) best = { o, s };
    }
    if (!best || best.s.score <= 0) {
      const top = [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, v]) => `${v} × ${k}`).join(', ');
      unfilled.push({ game_id: g.id, position: slot.position, reason: top ? `No conflict-free official (${top})` : 'No eligible officials' });
      continue;
    }
    proposals.push({ game_id: g.id, position: slot.position, official_id: best.o.id, official_name: best.o.name, score: best.s.score, breakdown: best.s.breakdown });
    const list = bookings.get(best.o.id) ?? [];
    list.push({ game_id: g.id, position: slot.position, start: g.start, end: g.end, venue_id: g.venue_id, lat: g.lat, lng: g.lng });
    bookings.set(best.o.id, list);
  }
  return { proposals, unfilled };
}
