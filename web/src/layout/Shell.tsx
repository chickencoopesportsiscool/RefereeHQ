import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LuLayoutDashboard, LuCalendarDays, LuClipboardList, LuCalendarRange, LuUsers, LuShieldCheck, LuUserCog, LuCalendarCheck, LuTrophy, LuMedal,
  LuShirt, LuMapPin, LuWallet, LuFileText, LuGraduationCap, LuBadgeCheck, LuMessagesSquare, LuMegaphone, LuChartColumn, LuFolderOpen,
  LuScrollText, LuSettings, LuServerCog, LuLifeBuoy, LuBell, LuMoon, LuSun, LuMenu, LuSearch, LuLogOut, LuUser, LuChevronsLeft, LuChevronsRight, LuX, LuWifi, LuWifiOff, LuCircleCheck,
} from 'react-icons/lu';
import { useAuth } from '../lib/auth';
import { Link, useLocation, useNavigate } from '../lib/router';
import { cx, relative } from '../lib/format';
import { get, post } from '../lib/api';
import { on, onStatus, connected as wsConnected } from '../lib/realtime';
import { useLocalStorage, useOnClickOutside } from '../lib/hooks';
import { Avatar, Kbd, Spinner, useToast } from '../ui/core';

export interface NavItem { to: string; label: string; icon: React.ComponentType<{ className?: string }>; perm?: string[]; badge?: string; tone?: 'red' | 'orange' | 'blue' }
export const NAV: { group: string; items: NavItem[] }[] = [
  { group: 'Operations', items: [
    { to: '/', label: 'Dashboard', icon: LuLayoutDashboard },
    { to: '/games', label: 'Games', icon: LuCalendarDays, perm: ['games.view', 'assignments.self'], badge: 'unfilled', tone: 'orange' },
    { to: '/assignments', label: 'Assignments', icon: LuClipboardList, perm: ['assignments.view_all', 'assignments.self'], badge: 'assignments', tone: 'orange' },
    { to: '/calendar', label: 'Calendar', icon: LuCalendarRange },
  ] },
  { group: 'People', items: [
    { to: '/people', label: 'People', icon: LuUsers, perm: ['users.view'], badge: 'pending_users', tone: 'blue' },
    { to: '/referees', label: 'Referees', icon: LuShieldCheck, perm: ['referees.view'] },
    { to: '/assignors', label: 'Assignors', icon: LuUserCog, perm: ['users.view'] },
    { to: '/availability', label: 'Availability', icon: LuCalendarCheck, perm: ['availability.self', 'availability.view_all'] },
  ] },
  { group: 'Competitions', items: [
    { to: '/competitions', label: 'Competitions', icon: LuTrophy, perm: ['competitions.view'] },
    { to: '/tournaments', label: 'Tournaments', icon: LuMedal, perm: ['tournaments.view'] },
    { to: '/teams', label: 'Teams', icon: LuShirt, perm: ['teams.view'] },
    { to: '/venues', label: 'Venues', icon: LuMapPin, perm: ['venues.view'] },
  ] },
  { group: 'Finance & Quality', items: [
    { to: '/payments', label: 'Payments', icon: LuWallet, perm: ['payments.self', 'payments.view_all'], badge: 'payments', tone: 'blue' },
    { to: '/match-reports', label: 'Match Reports', icon: LuFileText, perm: ['reports.submit', 'reports.view_all'], badge: 'reports', tone: 'red' },
    { to: '/assessments', label: 'Assessments', icon: LuGraduationCap, perm: ['assessments.self', 'assessments.conduct', 'assessments.view_all', 'assessments.manage'], badge: 'assessments', tone: 'orange' },
    { to: '/certifications', label: 'Certifications', icon: LuBadgeCheck, perm: ['certifications.self', 'certifications.view_all'], badge: 'certifications', tone: 'orange' },
  ] },
  { group: 'Communication', items: [
    { to: '/communications', label: 'Communications', icon: LuMessagesSquare, perm: ['messages.send'], badge: 'messages', tone: 'red' },
    { to: '/announcements', label: 'Announcements', icon: LuMegaphone, perm: ['announcements.view'] },
    { to: '/analytics', label: 'Analytics', icon: LuChartColumn, perm: ['analytics.view'] },
    { to: '/documents', label: 'Documents', icon: LuFolderOpen, perm: ['documents.view'] },
  ] },
  { group: 'Administration', items: [
    { to: '/audit-logs', label: 'Audit Logs', icon: LuScrollText, perm: ['audit.view'] },
    { to: '/settings', label: 'Organization Settings', icon: LuSettings, perm: ['settings.manage'] },
    { to: '/system', label: 'System Administration', icon: LuServerCog, perm: ['system.manage', 'permissions.manage'] },
    { to: '/help', label: 'Help Center', icon: LuLifeBuoy },
  ] },
];

function useBadges() {
  const { me } = useAuth();
  const [b, setB] = useState<Record<string, number>>({});
  const load = useCallback(() => { if (me) get('/api/badges').then(setB).catch(() => {}); }, [me]);
  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    let timer: any;
    const deb = () => { clearTimeout(timer); timer = setTimeout(load, 700); };
    const offs = [on('notification', deb), on('data', deb)];
    window.addEventListener('rhq:badges', deb);
    return () => { clearInterval(t); offs.forEach((f) => f()); window.removeEventListener('rhq:badges', deb); };
  }, [load]);
  return b;
}
export function refreshBadges() { window.dispatchEvent(new Event('rhq:badges')); }

function badgeValue(item: NavItem, b: Record<string, number>, can: (p: string) => boolean) {
  if (!item.badge) return 0;
  if (item.badge === 'assignments') return can('assignments.view_all') ? b.releases ?? 0 : b.my_pending ?? 0;
  if (item.badge === 'reports') return can('reports.review') ? b.reports ?? 0 : b.my_reports ?? 0;
  if (item.badge === 'unfilled') return can('assignments.view_all') ? b.unfilled ?? 0 : 0;
  return b[item.badge] ?? 0;
}

function Sidebar({ collapsed, onToggle, mobile, onClose }: { collapsed: boolean; onToggle?: () => void; mobile?: boolean; onClose?: () => void }) {
  const { me, can } = useAuth();
  const { path } = useLocation();
  const b = useBadges();
  const product = me?.branding?.product_name || 'RefereeHQ';
  return (
    <aside className={cx('flex h-full flex-col bg-navy-900 text-navy-200', collapsed ? 'w-[68px]' : 'w-[248px]')} style={{ background: me?.branding?.sidebar_color }} aria-label="Primary">
      <div className={cx('flex h-14 shrink-0 items-center gap-2.5 border-b border-white/6', collapsed ? 'justify-center px-2' : 'px-4')}>
        {me?.org?.logo ? <img src={me.org.logo} alt="" className="size-8 rounded-lg object-contain" /> : <img src="/logo.svg" alt="" className="size-8" />}
        {!collapsed && <div className="min-w-0 leading-tight"><p className="truncate font-display text-[15px] font-semibold tracking-tight text-white">{product}</p><p className="truncate text-[10.5px] font-medium uppercase tracking-wider text-navy-300">{me?.org?.name}</p></div>}
        {mobile && <button onClick={onClose} aria-label="Close menu" className="ml-auto rounded-lg p-1.5 text-navy-200 hover:bg-white/8"><LuX className="size-5" /></button>}
      </div>
      <nav className="flex-1 overflow-y-auto px-2.5 py-3">
        {NAV.map((g) => {
          const items = g.items.filter((i) => !i.perm || i.perm.some((p) => can(p)));
          if (!items.length) return null;
          return (
            <div key={g.group} className="mb-3">
              {!collapsed && <p className="mb-1 px-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-navy-300/70">{g.group}</p>}
              <ul className="space-y-0.5">
                {items.map((i) => {
                  const active = i.to === '/' ? path === '/' : path === i.to || path.startsWith(i.to + '/');
                  const n = badgeValue(i, b, can);
                  return (
                    <li key={i.to}>
                      <Link to={i.to} onClick={onClose} title={collapsed ? i.label : undefined} aria-current={active ? 'page' : undefined}
                        className={cx('group relative flex items-center gap-2.5 rounded-lg py-[7px] text-[13.5px] font-medium transition', collapsed ? 'justify-center px-2' : 'px-2.5',
                          active ? 'bg-white/10 text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]' : 'text-navy-200 hover:bg-white/5 hover:text-white')}>
                        {active && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-brand-500" />}
                        <i.icon className={cx('size-[18px] shrink-0', active ? 'text-brand-200' : 'text-navy-300 group-hover:text-white')} />
                        {!collapsed && <span className="truncate">{i.label}</span>}
                        {n > 0 && (collapsed
                          ? <span className="absolute right-1 top-1 size-2 rounded-full bg-orange-400" />
                          : <span className={cx('ml-auto rounded-full px-1.5 py-px text-[10.5px] font-bold tabular', i.tone === 'red' ? 'bg-red-500 text-white' : i.tone === 'blue' ? 'bg-brand-500 text-white' : 'bg-orange-400 text-navy-950')}>{n > 99 ? '99+' : n}</span>)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
      {onToggle && (
        <button onClick={onToggle} className="flex h-11 shrink-0 items-center justify-center gap-2 border-t border-white/6 text-xs font-medium text-navy-300 hover:text-white" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {collapsed ? <LuChevronsRight className="size-4" /> : <><LuChevronsLeft className="size-4" />Collapse</>}
        </button>
      )}
    </aside>
  );
}

function NotificationsMenu() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<any>(null);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  useOnClickOutside(ref, () => setOpen(false), open);
  const load = useCallback(() => get('/api/notifications?pageSize=12').then(setData).catch(() => {}), []);
  useEffect(() => { load(); return on('notification', load); }, [load]);
  const markAll = async () => { await post('/api/notifications/read', { all: true }); load(); refreshBadges(); };
  return (
    <div ref={ref} className="relative">
      <button onClick={() => { setOpen(!open); if (!open) load(); }} aria-label={`Notifications${data?.unread ? ` (${data.unread} unread)` : ''}`} className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-300 dark:hover:bg-white/8">
        <LuBell className="size-[19px]" />
        {data?.unread > 0 && <span className="absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold leading-4 text-white">{data.unread > 99 ? '99+' : data.unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[min(380px,calc(100vw-1.5rem))] animate-fade-in overflow-hidden rounded-xl border border-line bg-white shadow-pop dark:border-white/10 dark:bg-navy-850">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5 dark:border-white/8">
            <p className="text-sm font-semibold">Notifications</p>
            <button onClick={markAll} className="text-xs font-semibold text-brand-600 hover:underline">Mark all read</button>
          </div>
          <ul className="max-h-[420px] overflow-y-auto">
            {!data && <li className="p-4"><Spinner /></li>}
            {data?.rows?.length === 0 && <li className="px-4 py-8 text-center text-sm text-slate-500"><LuCircleCheck className="mx-auto mb-2 size-5 text-emerald-500" />You're all caught up.</li>}
            {data?.rows?.map((n: any) => (
              <li key={n.id}>
                <button className={cx('flex w-full gap-3 border-b border-line/60 px-4 py-3 text-left hover:bg-slate-50 dark:border-white/5 dark:hover:bg-white/4', !n.read_at && 'bg-brand-50/50 dark:bg-brand-500/5')}
                  onClick={async () => { await post('/api/notifications/read', { ids: [n.id] }); setOpen(false); refreshBadges(); if (n.link) navigate(n.link); }}>
                  <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-brand-500')} />
                  <span className="min-w-0"><span className="block text-[13px] font-medium text-slate-800 dark:text-slate-100">{n.title}</span>{n.body && <span className="mt-0.5 line-clamp-2 block text-xs text-slate-500">{n.body}</span>}<span className="mt-1 block text-[11px] text-slate-400">{relative(n.created_at)}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ label: string; sub?: string; to: string; kind: string }[]>([]);
  const [hi, setHi] = useState(0);
  const [loading, setLoading] = useState(false);
  const pages = useMemo(() => NAV.flatMap((g) => g.items).filter((i) => !i.perm || i.perm.some((p) => can(p))), [can]);
  useEffect(() => { if (!open) { setQ(''); setResults([]); } }, [open]);
  useEffect(() => {
    const s = q.trim();
    const pageHits = pages.filter((p) => p.label.toLowerCase().includes(s.toLowerCase())).map((p) => ({ label: p.label, to: p.to, kind: 'Page' }));
    if (s.length < 2) { setResults(pageHits); setHi(0); return; }
    setLoading(true);
    const t = setTimeout(async () => {
      const out = [...pageHits];
      try {
        const [games, refs] = await Promise.all([
          can('games.view') ? get(`/api/games?pageSize=5&q=${encodeURIComponent(s)}`) : Promise.resolve({ rows: [] }),
          can('referees.view') ? get(`/api/referees?pageSize=5&q=${encodeURIComponent(s)}`) : Promise.resolve({ rows: [] }),
        ]);
        refs.rows.forEach((r: any) => out.push({ label: `${r.first_name} ${r.last_name}`, sub: `${r.referee_code} · ${r.grade_name}`, to: `/referees/${r.id}`, kind: 'Referee' }));
        games.rows.forEach((g: any) => out.push({ label: `${g.home_team} vs ${g.away_team}`, sub: `${g.game_number} · ${g.competition}`, to: `/games/${g.id}`, kind: 'Game' }));
      } catch { /* ignore */ }
      setResults(out); setHi(0); setLoading(false);
    }, 220);
    return () => clearTimeout(t);
  }, [q, pages, can]);
  if (!open) return null;
  const go = (to: string) => { onClose(); navigate(to); };
  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center p-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Search">
      <div className="absolute inset-0 bg-navy-950/50 backdrop-blur-[2px]" onClick={onClose} />
      <div className="relative w-full max-w-xl animate-slide-up overflow-hidden rounded-2xl border border-line bg-white shadow-pop dark:border-white/10 dark:bg-navy-900">
        <div className="flex items-center gap-3 border-b border-line px-4 dark:border-white/8">
          <LuSearch className="size-5 text-slate-400" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages, referees, games…" className="h-14 w-full bg-transparent text-[15px] outline-none"
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, results.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
              if (e.key === 'Enter' && results[hi]) go(results[hi].to);
            }} />
          {loading && <Spinner />}
        </div>
        <ul className="max-h-[50vh] overflow-y-auto py-2">
          {results.length === 0 && <li className="px-4 py-6 text-center text-sm text-slate-500">{q.length < 2 ? 'Type to search' : 'No results'}</li>}
          {results.map((r, i) => (
            <li key={r.kind + r.to}>
              <button onMouseEnter={() => setHi(i)} onClick={() => go(r.to)} className={cx('flex w-full items-center justify-between gap-3 px-4 py-2 text-left', i === hi && 'bg-brand-50 dark:bg-white/6')}>
                <span className="min-w-0"><span className="block truncate text-sm font-medium">{r.label}</span>{r.sub && <span className="block truncate text-xs text-slate-500">{r.sub}</span>}</span>
                <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-500 dark:bg-white/8">{r.kind}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const { me, logout } = useAuth();
  const [collapsed, setCollapsed] = useLocalStorage('rhq.sidebar.collapsed', false);
  const [dark, setDark] = useLocalStorage('rhq.dark', false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [online, setOnline] = useState(wsConnected);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useOnClickOutside(menuRef, () => setMenu(false), menu);
  const toast = useToast();
  const navigate = useNavigate();
  const { path } = useLocation();
  useEffect(() => { document.documentElement.classList.toggle('dark', dark); }, [dark]);
  useEffect(() => onStatus(setOnline), []);
  useEffect(() => { setMobileOpen(false); }, [path]);
  useEffect(() => on('notification', (p) => toast.info(p.title, p.body, p.link ? { label: 'Open', onClick: () => navigate(p.link) } : undefined)), [toast, navigate]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const u = me!.user;
  const name = `${u.first_name} ${u.last_name}`;
  return (
    <div className="flex min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">Skip to content</a>
      <div className="no-print sticky top-0 hidden h-screen shrink-0 lg:block"><Sidebar collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} /></div>
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-[90] lg:hidden">
          <div className="absolute inset-0 animate-fade-in bg-navy-950/60" onClick={() => setMobileOpen(false)} />
          <div className="relative h-full w-[260px] animate-slide-up"><Sidebar collapsed={false} mobile onClose={() => setMobileOpen(false)} /></div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {me?.demo && me?.branding?.show_demo_banner !== false && (
          <div className="no-print bg-gradient-to-r from-amber-100 to-amber-50 px-4 py-1.5 text-center text-[12px] font-medium text-amber-900 dark:from-amber-500/15 dark:to-amber-500/5 dark:text-amber-200">
            Demonstration environment — all people, competitions, certifications and payments are simulated. No real funds move and no external messages are sent.
          </div>
        )}
        <header className="no-print sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-line bg-white/85 px-3 backdrop-blur-md sm:px-5 dark:border-white/8 dark:bg-navy-900/85">
          <button className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-white/8" aria-label="Open menu" onClick={() => setMobileOpen(true)}><LuMenu className="size-5" /></button>
          <button onClick={() => setPalette(true)} className="flex h-9 max-w-md flex-1 items-center gap-2 rounded-lg border border-line bg-slate-50 px-3 text-left text-sm text-slate-400 transition hover:border-slate-300 dark:border-white/10 dark:bg-navy-850">
            <LuSearch className="size-4" /><span className="flex-1 truncate">Search referees, games, pages…</span><span className="hidden sm:inline"><Kbd>⌘K</Kbd></span>
          </button>
          <div className="ml-auto flex items-center gap-1">
            <span className={cx('mr-1 hidden items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium md:inline-flex', online ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-slate-100 text-slate-500 dark:bg-white/5')} title={online ? 'Live updates connected' : 'Reconnecting to live updates…'}>
              {online ? <LuWifi className="size-3.5" /> : <LuWifiOff className="size-3.5" />}{online ? 'Live' : 'Offline'}
            </span>
            <button onClick={() => setDark(!dark)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-300 dark:hover:bg-white/8" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}>{dark ? <LuSun className="size-[19px]" /> : <LuMoon className="size-[19px]" />}</button>
            <NotificationsMenu />
            <div ref={menuRef} className="relative ml-1">
              <button onClick={() => setMenu(!menu)} className="flex items-center gap-2 rounded-lg py-1 pl-1 pr-2 hover:bg-slate-100 dark:hover:bg-white/8" aria-haspopup="menu" aria-expanded={menu}>
                <Avatar name={name} color={u.avatar_color} size={30} />
                <span className="hidden text-left leading-tight md:block"><span className="block text-[13px] font-semibold text-slate-800 dark:text-white">{name}</span><span className="block text-[11px] text-slate-500">{u.role_name}</span></span>
              </button>
              {menu && (
                <div role="menu" className="absolute right-0 z-50 mt-2 w-60 animate-fade-in overflow-hidden rounded-xl border border-line bg-white py-1 shadow-pop dark:border-white/10 dark:bg-navy-850">
                  <div className="border-b border-line px-4 py-3 dark:border-white/8"><p className="text-sm font-semibold">{name}</p><p className="truncate text-xs text-slate-500">{u.email}</p>{u.referee_code && <p className="mt-1 font-mono text-[11px] text-slate-400">{u.referee_code} · {u.grade_name}</p>}</div>
                  <Link to="/profile" onClick={() => setMenu(false)} className="flex items-center gap-2.5 px-4 py-2 text-sm hover:bg-slate-50 dark:hover:bg-white/5"><LuUser className="size-4 opacity-70" />My profile & security</Link>
                  {u.referee_code && <Link to={`/referees/${u.id}`} onClick={() => setMenu(false)} className="flex items-center gap-2.5 px-4 py-2 text-sm hover:bg-slate-50 dark:hover:bg-white/5"><LuShieldCheck className="size-4 opacity-70" />My referee record</Link>}
                  <Link to="/help" onClick={() => setMenu(false)} className="flex items-center gap-2.5 px-4 py-2 text-sm hover:bg-slate-50 dark:hover:bg-white/5"><LuLifeBuoy className="size-4 opacity-70" />Help Center</Link>
                  <button onClick={() => { setMenu(false); logout(); }} className="flex w-full items-center gap-2.5 border-t border-line px-4 py-2 text-sm text-red-600 hover:bg-red-50 dark:border-white/8 dark:hover:bg-red-500/10"><LuLogOut className="size-4" />Sign out</button>
                </div>
              )}
            </div>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1600px] flex-1 px-3 py-5 sm:px-6 sm:py-6">{children}</main>
      </div>
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
    </div>
  );
}
