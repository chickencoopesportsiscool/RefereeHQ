/**
 * Unit tests for pure modules: assignment engine, money/CSV/ICS formatting, crypto (scrypt, TOTP), time zones.
 * Run: npm run test:unit
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, score, autoAssign, availabilityFor, type EngineGame, type EngineOfficial, type EngineSettings, type Booking } from '../server/domain/engine.ts';
import { csvEscape, toCsv, parseCsv, toIcs, dollarsToCents, formatCents, haversineMiles, estimateTravelMinutes } from '../server/lib/formats.ts';
import { hashPassword, verifyPassword, totpCode, verifyTotp, base32Encode, base32Decode } from '../server/lib/crypto.ts';
import { zonedToUtc, zonedParts, addDays, weekdayOf } from '../server/lib/time.ts';

const TZ = 'America/Phoenix';
const ST: EngineSettings = { tz: TZ, min_rest_minutes: 30, travel_buffer_minutes: 15, block_expired_certifications: true, enforce_minimum_age: true, youth_requires_safeguarding: true, adult_competitions_min_age: 18 };
const at = (d: string, t: string) => zonedToUtc(d, t, TZ).getTime();

function game(over: Partial<EngineGame> = {}): EngineGame {
  const start = at('2030-03-09', '10:00');
  return {
    id: 1, start, end: start + 100 * 60000, venue_id: 10, lat: 33.35, lng: -111.79, city: 'Gilbert', competition_id: 5, comp_level: 'competitive', min_referee_age: 14,
    requires_background: true, requires_safeguarding: true, requires_fitness: false, age_group: 'U15', home_team_id: 100, away_team_id: 101, home_club: 'Desert Sky FC', away_club: 'Agave United',
    is_priority: false, is_playoff: false, positions: { REF: { min_grade_rank: 3, required: true }, AR1: { min_grade_rank: 2, required: true } }, ...over,
  };
}
function official(over: Partial<EngineOfficial> = {}): EngineOfficial {
  return {
    id: 7, name: 'Test Official', role: 'referee', status: 'active', grade: 'regional', grade_name: 'Regional Referee', grade_rank: 4, years_experience: 6, birth_year: 1990, is_minor: false,
    home_lat: 33.42, home_lng: -111.83, city: 'Mesa', preferred_travel_miles: 40, max_games_per_day: 3, preferred_positions: ['REF'], preferred_competition_ids: [5], preferred_cities: ['Gilbert'],
    admin_rating: 4, avg_assessment: 7.5, position_counts: { REF: 40, AR1: 30 }, total_games: 70,
    cert: { status: 'Active', expiration_date: '2031-01-01', background_status: 'cleared', safeguarding_status: 'complete', fitness_status: 'passed' },
    conflicts: [], availability: [], ...over,
  };
}
const types = (ev: { hard: { type: string }[]; warnings: { type: string }[] }) => [...ev.hard.map((i) => i.type), ...ev.warnings.map((i) => i.type)];

describe('assignment engine — hard restrictions', () => {
  test('eligible official has no issues', () => {
    const ev = evaluate(official(), game(), 'REF', [], ST);
    assert.deepEqual(ev.hard, []);
    assert.deepEqual(ev.warnings, []);
  });
  test('expired certification blocks assignment', () => {
    const ev = evaluate(official({ cert: { status: 'Expired', expiration_date: '2029-01-01', background_status: 'cleared', safeguarding_status: 'complete', fitness_status: 'passed' } }), game(), 'REF', [], ST);
    assert.ok(ev.hard.some((i) => i.type === 'certification_expired'), types(ev).join());
  });
  test('certification expiring before the match blocks assignment', () => {
    const ev = evaluate(official({ cert: { status: 'Active', expiration_date: '2030-03-01', background_status: 'cleared', safeguarding_status: 'complete', fitness_status: 'passed' } }), game(), 'REF', [], ST);
    assert.ok(ev.hard.some((i) => i.type === 'certification_expired'), types(ev).join());
  });
  test('suspended certification and missing certification block', () => {
    assert.ok(evaluate(official({ cert: { status: 'Suspended', expiration_date: '2031-01-01', background_status: 'cleared', safeguarding_status: 'complete', fitness_status: 'passed' } }), game(), 'REF', [], ST).hard.some((i) => i.type === 'certification_suspended'));
    assert.ok(evaluate(official({ cert: null }), game(), 'REF', [], ST).hard.some((i) => i.type === 'certification_missing'));
  });
  test('background check and safeguarding requirements are enforced', () => {
    const ev = evaluate(official({ cert: { status: 'Active', expiration_date: '2031-01-01', background_status: 'pending', safeguarding_status: 'expired', fitness_status: 'passed' } }), game(), 'REF', [], ST);
    assert.ok(ev.hard.some((i) => i.type === 'background_check'));
    assert.ok(ev.hard.some((i) => i.type === 'safeguarding'));
  });
  test('inactive accounts cannot be assigned', () => {
    assert.ok(evaluate(official({ status: 'suspended' }), game(), 'REF', [], ST).hard.some((i) => i.type === 'account_status'));
  });
  test('minimum referee age for adult competitions', () => {
    const ev = evaluate(official({ birth_year: 2016, is_minor: true }), game({ comp_level: 'adult', age_group: 'Adult', min_referee_age: 18 }), 'AR1', [], ST);
    assert.ok(ev.hard.some((i) => i.type === 'age_eligibility'), types(ev).join());
  });
  test('declared conflict of interest with a club blocks', () => {
    const ev = evaluate(official({ conflicts: [{ club_name: 'Desert Sky FC', team_id: null, reason: 'Coaches U12 team' }] }), game(), 'REF', [], ST);
    assert.ok(ev.hard.some((i) => i.type === 'declared_conflict'));
  });
  test('overlapping match and multiple positions in one match block', () => {
    const g = game();
    const overlap: Booking = { game_id: 2, position: 'REF', start: g.start + 30 * 60000, end: g.end + 30 * 60000, venue_id: 11, lat: 33.4, lng: -111.9 };
    assert.ok(evaluate(official(), g, 'REF', [overlap], ST).hard.some((i) => i.type === 'overlap'));
    const same: Booking = { game_id: 1, position: 'AR1', start: g.start, end: g.end, venue_id: 10, lat: 33.35, lng: -111.79 };
    const ev = evaluate(official(), g, 'REF', [same], ST);
    assert.ok(ev.hard.some((i) => i.type === 'multiple_positions' || i.type === 'duplicate_assignment'), types(ev).join());
  });
});

describe('assignment engine — warnings', () => {
  test('insufficient rest between matches warns', () => {
    const g = game();
    const before: Booking = { game_id: 3, position: 'REF', start: g.start - 110 * 60000, end: g.start - 5 * 60000, venue_id: 10, lat: 33.35, lng: -111.79 };
    const ev = evaluate(official(), g, 'REF', [before], ST);
    assert.equal(ev.hard.length, 0, types(ev).join());
    assert.ok(ev.warnings.some((i) => i.type === 'rest_period'));
  });
  test('grade below the competition minimum warns', () => {
    const ev = evaluate(official({ grade_rank: 1, grade: 'grassroots' }), game(), 'REF', [], ST);
    assert.ok(ev.warnings.some((i) => i.type === 'grade_level'), types(ev).join());
  });
  test('marked unavailable warns and availability is computed in org time zone', () => {
    const rules = [{ kind: 'date' as const, weekday: null, date: '2030-03-09', end_date: null, start_time: null, end_time: null, status: 'unavailable' as const }];
    const ev = evaluate(official({ availability: rules }), game(), 'REF', [], ST);
    assert.equal(ev.availability, 'unavailable');
    assert.ok(ev.warnings.some((i) => i.type === 'unavailable'));
  });
  test('recurring weekly window', () => {
    const g = game();
    const sat = weekdayOf('2030-03-09');
    assert.equal(availabilityFor([{ kind: 'recurring', weekday: sat, date: null, end_date: null, start_time: '08:00', end_time: '14:00', status: 'available' }], g, TZ), 'available');
    assert.equal(availabilityFor([{ kind: 'recurring', weekday: sat, date: null, end_date: null, start_time: '13:00', end_time: '18:00', status: 'available' }], g, TZ) === 'available', false);
    assert.equal(availabilityFor([{ kind: 'vacation', weekday: null, date: '2030-03-01', end_date: '2030-03-15', start_time: null, end_time: null, status: 'unavailable' }], g, TZ), 'unavailable');
  });
  test('daily workload limit warns', () => {
    const g = game();
    const b = (h: number, id: number): Booking => ({ game_id: id, position: 'AR1', start: at('2030-03-09', `${String(h).padStart(2, '0')}:00`), end: at('2030-03-09', `${String(h).padStart(2, '0')}:00`) + 90 * 60000, venue_id: 10, lat: 33.35, lng: -111.79 });
    const ev = evaluate(official({ max_games_per_day: 2 }), g, 'REF', [b(6, 11), b(13, 12)], ST);
    assert.ok(ev.warnings.some((i) => i.type === 'daily_workload'), types(ev).join());
  });
});

describe('assignment engine — scoring and auto-assign', () => {
  test('score is bounded 0..100 and explained', () => {
    const o = official(), g = game();
    const s = score(o, g, 'REF', evaluate(o, g, 'REF', [], ST), 0);
    assert.ok(s.score >= 0 && s.score <= 100);
    assert.ok(s.breakdown.length >= 6);
    for (const b of s.breakdown) assert.ok(b.note.length > 0 && b.points <= b.max);
  });
  test('higher-qualified official outscores a lower one', () => {
    const g = game();
    const a = official({ id: 1, grade_rank: 6, avg_assessment: 8.5 }), b = official({ id: 2, grade_rank: 3, avg_assessment: 5, years_experience: 1, total_games: 3, position_counts: {} });
    assert.ok(score(a, g, 'REF', evaluate(a, g, 'REF', [], ST), 0).score > score(b, g, 'REF', evaluate(b, g, 'REF', [], ST), 0).score);
  });
  test('auto-assign never proposes an official with a hard restriction or warning', () => {
    const g1 = game({ id: 1 }), g2 = game({ id: 2, start: g1.start + 30 * 60000, end: g1.end + 30 * 60000, venue_id: 12 });
    const good = official({ id: 1, name: 'Good' });
    const expired = official({ id: 2, name: 'Expired', grade_rank: 9, cert: { status: 'Expired', expiration_date: '2020-01-01', background_status: 'cleared', safeguarding_status: 'complete', fitness_status: 'passed' } });
    const conflicted = official({ id: 3, name: 'Conflicted', grade_rank: 9, conflicts: [{ club_name: 'Agave United', team_id: null, reason: 'Parent' }] });
    const res = autoAssign([g1, g2], [{ game_id: 1, position: 'REF' }, { game_id: 2, position: 'REF' }, { game_id: 1, position: 'AR1' }], [good, expired, conflicted], new Map(), ST);
    assert.ok(res.proposals.every((p) => p.official_id === 1));
    // the same official cannot take overlapping games or two positions in one game
    assert.equal(res.proposals.length, 1);
    assert.equal(res.unfilled.length, 2);
    for (const u of res.unfilled) assert.ok(u.reason.length > 0);
  });
  test('auto-assign is deterministic', () => {
    const gs = [game({ id: 1 }), game({ id: 2, start: at('2030-03-09', '14:00'), end: at('2030-03-09', '15:40') })];
    const os = [official({ id: 1 }), official({ id: 2, name: 'B' }), official({ id: 3, name: 'C', grade_rank: 5 })];
    const open = gs.flatMap((g) => [{ game_id: g.id, position: 'REF' }, { game_id: g.id, position: 'AR1' }]);
    assert.deepEqual(autoAssign(gs, open, os, new Map(), ST), autoAssign(gs, open, os, new Map(), ST));
  });
});

describe('money', () => {
  test('dollars to integer cents without floating point drift', () => {
    assert.equal(dollarsToCents('65'), 6500);
    assert.equal(dollarsToCents('0.10'), 10);
    assert.equal(dollarsToCents('19.99'), 1999);
    assert.equal(dollarsToCents('1,234.5'), 123450);
    assert.equal(dollarsToCents(0.1 + 0.2), 30);
    assert.throws(() => dollarsToCents('abc'));
  });
  test('formats cents', () => {
    assert.equal(formatCents(6500), '$65.00');
    assert.equal(formatCents(-1999), '-$19.99');
  });
});

describe('CSV / ICS', () => {
  test('escapes quotes, commas and guards against formula injection', () => {
    assert.equal(csvEscape('a,b'), '"a,b"');
    assert.equal(csvEscape('say "hi"'), '"say ""hi"""');
    assert.ok(!csvEscape('=HYPERLINK("x")').startsWith('='));
    assert.ok(!csvEscape('+1').startsWith('+') || csvEscape('+1').startsWith("'"));
  });
  test('round-trips through the parser', () => {
    const csv = toCsv([{ a: 'x,y', b: 'line1\nline2', c: 3 }]);
    const rows = parseCsv(csv);
    assert.deepEqual(rows[0], ['a', 'b', 'c']);
    assert.deepEqual(rows[1], ['x,y', 'line1\nline2', '3']);
  });
  test('ICS uses UTC timestamps', () => {
    const ics = toIcs('Test', [{ uid: 'g1@refereehq', start: new Date('2030-03-09T17:00:00Z'), end: new Date('2030-03-09T18:40:00Z'), summary: 'REF: A vs B' }]);
    assert.match(ics, /BEGIN:VCALENDAR/);
    assert.match(ics, /DTSTART:20300309T170000Z/);
    assert.match(ics, /END:VEVENT/);
  });
});

describe('geo / travel estimates', () => {
  test('haversine distance Phoenix → Tucson ≈ 105 miles', () => {
    const d = haversineMiles(33.4484, -112.074, 32.2226, -110.9747);
    assert.ok(d > 100 && d < 112, String(d));
    assert.ok(estimateTravelMinutes(d) > 100);
  });
});

describe('time zones', () => {
  test('America/Phoenix has no DST: 10:00 is always 17:00 UTC', () => {
    assert.equal(zonedToUtc('2026-01-15', '10:00', TZ).toISOString(), '2026-01-15T17:00:00.000Z');
    assert.equal(zonedToUtc('2026-07-15', '10:00', TZ).toISOString(), '2026-07-15T17:00:00.000Z');
    assert.equal(zonedToUtc('2026-03-08', '10:00', TZ).toISOString(), '2026-03-08T17:00:00.000Z');
  });
  test('DST zones shift', () => {
    assert.equal(zonedToUtc('2026-01-15', '10:00', 'America/Denver').toISOString(), '2026-01-15T17:00:00.000Z');
    assert.equal(zonedToUtc('2026-07-15', '10:00', 'America/Denver').toISOString(), '2026-07-15T16:00:00.000Z');
  });
  test('zonedParts and date arithmetic', () => {
    const p = zonedParts(new Date('2026-12-06T06:30:00Z'), TZ);
    assert.equal(p.date, '2026-12-05');
    assert.equal(p.time, '23:30');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  });
});

describe('crypto', () => {
  test('scrypt hashes verify and reject wrong passwords', async () => {
    const h = await hashPassword('correct horse');
    assert.ok(!h.includes('correct horse'));
    assert.equal(await verifyPassword('correct horse', h), true);
    assert.equal(await verifyPassword('wrong', h), false);
    assert.notEqual(await hashPassword('correct horse'), h, 'salted');
  });
  test('TOTP matches RFC 6238 test vector', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    assert.equal(base32Decode(secret).toString(), '12345678901234567890');
    assert.equal(totpCode(secret, 59000), '287082');
    assert.equal(totpCode(secret, 1111111109000), '081804');
    assert.equal(verifyTotp(secret, totpCode(secret)), true);
    assert.equal(verifyTotp(secret, '000000') && totpCode(secret) !== '000000', false);
  });
});
