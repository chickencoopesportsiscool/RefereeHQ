/** Formatting helpers. All game times are shown in the organization's time zone (Arizona has no DST). */
let orgTz = 'America/Phoenix';
let currency = 'USD';
export function setLocale(tz: string, cur: string) { orgTz = tz || orgTz; currency = cur || currency; (window as any).__orgTz = orgTz; }
export function tz() { return orgTz; }

const cache = new Map<string, Intl.DateTimeFormat>();
function fmt(opts: Intl.DateTimeFormatOptions) {
  const key = JSON.stringify(opts) + orgTz;
  let f = cache.get(key);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: orgTz, ...opts }); cache.set(key, f); }
  return f;
}
export const toDate = (d: string | Date | null | undefined) => (d ? (d instanceof Date ? d : new Date(d)) : null);

export function fDate(d: string | Date | null | undefined, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }) {
  const x = toDate(d); return x ? fmt(opts).format(x) : '—';
}
export function fDay(d: string | Date | null | undefined) { return fDate(d, { weekday: 'short', month: 'short', day: 'numeric' }); }
export function fTime(d: string | Date | null | undefined) { const x = toDate(d); return x ? fmt({ hour: 'numeric', minute: '2-digit' }).format(x) : '—'; }
export function fDateTime(d: string | Date | null | undefined) { const x = toDate(d); return x ? `${fDay(x)} · ${fTime(x)}` : '—'; }
export function fFull(d: string | Date | null | undefined) { return fDate(d, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); }

/** Calendar date only (YYYY-MM-DD strings from the DB). Avoids time-zone shifts. */
export function fYmd(s: string | null | undefined, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }) {
  if (!s) return '—';
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function parts(d: string | Date) {
  const p: Record<string, string> = {};
  for (const x of fmt({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(toDate(d)!)) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
export function todayYmd() { return parts(new Date()).date; }
export function addDays(ymd: string, n: number) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function weekday(ymd: string) { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }

export function relative(d: string | Date | null | undefined) {
  const x = toDate(d);
  if (!x) return '—';
  const diff = (x.getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return fDate(x);
}

export function money(cents: number | string | null | undefined, opts: { compact?: boolean } = {}) {
  if (cents === null || cents === undefined || cents === '') return '—';
  const v = Number(cents) / 100;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: opts.compact && Math.abs(v) >= 1000 ? 0 : 2, notation: opts.compact && Math.abs(v) >= 100000 ? 'compact' : 'standard' }).format(v);
}
export function num(n: number | string | null | undefined) { return n === null || n === undefined ? '—' : new Intl.NumberFormat('en-US').format(Number(n)); }
export function pct(n: number | string | null | undefined, digits = 1) { return n === null || n === undefined ? '—' : `${Number(n).toFixed(digits)}%`; }
export function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join(''); }
/** Parse "$1,165.50" → 116550 cents without floating point error. */
export function toCents(s: string): number | null {
  const t = s.replace(/[$,\s]/g, '');
  if (!/^-?\d+(\.\d{0,2})?$/.test(t)) return null;
  const neg = t.startsWith('-');
  const [w, f = ''] = t.replace('-', '').split('.');
  const c = Number(w) * 100 + Number((f + '00').slice(0, 2));
  return neg ? -c : c;
}
export function centsToInput(c: number | null | undefined) { return c === null || c === undefined ? '' : (c / 100).toFixed(2); }
export function plural(n: number, w: string, p = w + 's') { return `${num(n)} ${n === 1 ? w : p}`; }
export function cx(...c: (string | false | null | undefined)[]) { return c.filter(Boolean).join(' '); }
export function humanize(s: string | null | undefined) { return s ? s.replace(/[_.]/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()) : '—'; }
