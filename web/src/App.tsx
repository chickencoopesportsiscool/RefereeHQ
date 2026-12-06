import React, { useEffect } from 'react';
import { LuCompass, LuShieldOff } from 'react-icons/lu';
import { useAuth } from './lib/auth';
import { match, useLocation, useNavigate, Link } from './lib/router';
import { Shell } from './layout/Shell';
import { Button, EmptyState, Skeleton } from './ui/core';
import { LoginPage, RegisterPage, VerifyEmailPage, ForgotPasswordPage, ResetPasswordPage } from './pages/Auth';
import { DashboardPage } from './pages/Dashboard';
import { GamesPage } from './pages/Games';
import { GameDetailPage } from './pages/GameDetail';
import { AssignmentsPage } from './pages/Assignments';
import { CalendarPage } from './pages/Calendar';
import { PeoplePage, RefereesPage, RefereeProfilePage, AssignorsPage } from './pages/People';
import { AvailabilityPage } from './pages/Availability';
import { CompetitionsPage, CompetitionDetailPage, TournamentsPage, TournamentDetailPage, AppointmentSheetPage, TeamsPage, VenuesPage, VenueDetailPage } from './pages/Catalog';
import { PaymentsPage, BatchDetailPage, InvoicePage } from './pages/Payments';
import { MatchReportsPage, MatchReportPage, AssessmentsPage, AssessmentPage, DevelopmentPage, CertificationsPage } from './pages/Quality';
import { CommunicationsPage, AnnouncementsPage, AnalyticsPage, DocumentsPage } from './pages/Comms';
import { AuditLogsPage, SettingsPage, SystemPage, HelpPage, ProfilePage } from './pages/Admin';

type Route = { path: string; perm?: string[]; render: (p: Record<string, string>) => React.ReactNode; title: string };
const ROUTES: Route[] = [
  { path: '/', title: 'Dashboard', render: () => <DashboardPage /> },
  { path: '/games', title: 'Games', perm: ['games.view', 'assignments.self'], render: () => <GamesPage /> },
  { path: '/games/:id', title: 'Game', render: (p) => <GameDetailPage id={p.id} key={p.id} /> },
  { path: '/assignments', title: 'Assignments', perm: ['assignments.view_all', 'assignments.self'], render: () => <AssignmentsPage /> },
  { path: '/calendar', title: 'Calendar', render: () => <CalendarPage /> },
  { path: '/people', title: 'People', perm: ['users.view'], render: () => <PeoplePage /> },
  { path: '/referees', title: 'Referees', perm: ['referees.view'], render: () => <RefereesPage /> },
  { path: '/referees/:id', title: 'Referee', render: (p) => <RefereeProfilePage id={p.id} key={p.id} /> },
  { path: '/assignors', title: 'Assignors', perm: ['users.view'], render: () => <AssignorsPage /> },
  { path: '/availability', title: 'Availability', perm: ['availability.self', 'availability.view_all'], render: () => <AvailabilityPage /> },
  { path: '/competitions', title: 'Competitions', perm: ['competitions.view'], render: () => <CompetitionsPage /> },
  { path: '/competitions/:id', title: 'Competition', perm: ['competitions.view'], render: (p) => <CompetitionDetailPage id={p.id} key={p.id} /> },
  { path: '/tournaments', title: 'Tournaments', perm: ['tournaments.view'], render: () => <TournamentsPage /> },
  { path: '/tournaments/:id', title: 'Tournament', perm: ['tournaments.view'], render: (p) => <TournamentDetailPage id={p.id} key={p.id} /> },
  { path: '/appointments/:gameId', title: 'Appointment', render: (p) => <AppointmentSheetPage gameId={p.gameId} /> },
  { path: '/teams', title: 'Teams', perm: ['teams.view'], render: () => <TeamsPage /> },
  { path: '/venues', title: 'Venues', perm: ['venues.view'], render: () => <VenuesPage /> },
  { path: '/venues/:id', title: 'Venue', perm: ['venues.view'], render: (p) => <VenueDetailPage id={p.id} key={p.id} /> },
  { path: '/payments', title: 'Payments', perm: ['payments.self', 'payments.view_all'], render: () => <PaymentsPage /> },
  { path: '/payments/batches/:id', title: 'Payment batch', perm: ['payments.view_all'], render: (p) => <BatchDetailPage id={p.id} /> },
  { path: '/payments/invoice/:refereeId', title: 'Invoice', perm: ['payments.self', 'payments.view_all'], render: (p) => <InvoicePage refereeId={p.refereeId} /> },
  { path: '/match-reports', title: 'Match reports', perm: ['reports.submit', 'reports.view_all'], render: () => <MatchReportsPage /> },
  { path: '/match-reports/:gameId', title: 'Match report', perm: ['reports.submit', 'reports.view_all'], render: (p) => <MatchReportPage gameId={p.gameId} key={p.gameId} /> },
  { path: '/assessments', title: 'Assessments', perm: ['assessments.self', 'assessments.conduct', 'assessments.view_all', 'assessments.manage'], render: () => <AssessmentsPage /> },
  { path: '/assessments/:id', title: 'Assessment', render: (p) => <AssessmentPage id={p.id} key={p.id} /> },
  { path: '/development/:refereeId', title: 'Development', render: (p) => <DevelopmentPage refereeId={p.refereeId} key={p.refereeId} /> },
  { path: '/certifications', title: 'Certifications', perm: ['certifications.self', 'certifications.view_all'], render: () => <CertificationsPage /> },
  { path: '/communications', title: 'Communications', perm: ['messages.send'], render: () => <CommunicationsPage /> },
  { path: '/announcements', title: 'Announcements', perm: ['announcements.view'], render: () => <AnnouncementsPage /> },
  { path: '/analytics', title: 'Analytics', perm: ['analytics.view'], render: () => <AnalyticsPage /> },
  { path: '/analytics/:key', title: 'Analytics', perm: ['analytics.view'], render: (p) => <AnalyticsPage reportKey={p.key} /> },
  { path: '/documents', title: 'Documents', perm: ['documents.view'], render: () => <DocumentsPage /> },
  { path: '/audit-logs', title: 'Audit logs', perm: ['audit.view'], render: () => <AuditLogsPage /> },
  { path: '/settings', title: 'Organization settings', perm: ['settings.manage'], render: () => <SettingsPage /> },
  { path: '/system', title: 'System administration', perm: ['system.manage', 'permissions.manage'], render: () => <SystemPage /> },
  { path: '/help', title: 'Help Center', render: () => <HelpPage /> },
  { path: '/profile', title: 'My profile', render: () => <ProfilePage /> },
];
const PUBLIC: Record<string, () => React.ReactNode> = {
  '/login': () => <LoginPage />, '/register': () => <RegisterPage />, '/verify-email': () => <VerifyEmailPage />,
  '/forgot-password': () => <ForgotPasswordPage />, '/reset-password': () => <ResetPasswordPage />,
};

export function App() {
  const { me, loading, can } = useAuth();
  const { path, search } = useLocation();
  const navigate = useNavigate();
  const pub = PUBLIC[path];
  useEffect(() => {
    if (loading) return;
    if (!me && !pub) navigate(`/login${path !== '/' ? `?next=${encodeURIComponent(path + search)}` : ''}`, { replace: true });
    if (me && (path === '/login' || path === '/register')) navigate('/', { replace: true });
  }, [me, loading, path, pub, navigate, search]);
  let found: { r: Route; params: Record<string, string> } | null = null;
  for (const r of ROUTES) { const p = match(r.path, path); if (p) { found = { r, params: p }; break; } }
  useEffect(() => { document.title = `${found?.r.title ?? (pub ? 'Sign in' : 'Not found')} · ${me?.branding?.product_name ?? 'RefereeHQ'}`; }, [found, pub, me]);
  if (loading) return <div className="flex min-h-screen items-center justify-center"><div className="w-64 space-y-3"><Skeleton className="mx-auto size-12 rounded-xl" /><Skeleton className="h-3" /><Skeleton className="h-3 w-2/3" /></div></div>;
  if (pub) return <>{pub()}</>;
  if (!me) return null;
  if (!found) return <Shell><EmptyState icon={LuCompass} title="Page not found" body="The page you're looking for doesn't exist or was moved." action={<Link to="/"><Button variant="primary">Go to dashboard</Button></Link>} /></Shell>;
  if (found.r.perm && !found.r.perm.some((p) => can(p))) return <Shell><EmptyState icon={LuShieldOff} title="Access restricted" body="Your role does not include access to this page. Contact an administrator if you need it." action={<Link to="/"><Button>Back to dashboard</Button></Link>} /></Shell>;
  return <Shell>{found.r.render(found.params)}</Shell>;
}
