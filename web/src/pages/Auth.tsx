import React, { useState } from 'react';
import { LuLogIn, LuShieldCheck, LuCalendarCheck, LuZap, LuArrowLeft, LuMailCheck, LuKeyRound } from 'react-icons/lu';
import { post, ApiError, setCsrf } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Link, useNavigate, useQueryParams } from '../lib/router';
import { Button, Field, Input, Select } from '../ui/core';

function Pitch() {
  return (
    <svg viewBox="0 0 400 260" className="absolute inset-x-0 bottom-0 w-full opacity-[0.13]" aria-hidden>
      <g fill="none" stroke="white" strokeWidth="1.5">
        <rect x="10" y="10" width="380" height="240" rx="4" /><line x1="200" y1="10" x2="200" y2="250" /><circle cx="200" cy="130" r="38" />
        <rect x="10" y="70" width="56" height="120" /><rect x="334" y="70" width="56" height="120" /><rect x="10" y="102" width="20" height="56" /><rect x="370" y="102" width="20" height="56" />
        <path d="M66 105a30 30 0 0 1 0 50M334 105a30 30 0 0 0 0 50" />
      </g>
    </svg>
  );
}

export function AuthLayout({ children, title, subtitle }: { children: React.ReactNode; title: string; subtitle?: string }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden overflow-hidden bg-navy-900 p-12 text-white lg:flex lg:flex-col">
        <div className="absolute -right-24 -top-24 size-96 rounded-full bg-brand-600/30 blur-3xl" />
        <div className="absolute -bottom-32 -left-20 size-96 rounded-full bg-violet-600/20 blur-3xl" />
        <div className="relative flex items-center gap-3"><img src="/logo.svg" alt="" className="size-10" /><span className="font-display text-xl font-semibold tracking-tight">RefereeHQ</span></div>
        <div className="relative mt-auto max-w-md pb-24">
          <h2 className="font-display text-[34px] font-semibold leading-[1.1] tracking-tight">Every match covered.<br /><span className="text-brand-200">Every official accounted for.</span></h2>
          <p className="mt-4 text-[15px] leading-relaxed text-navy-200">Assigning, availability, payments, match reports and referee development for clubs, leagues, schools and tournaments — in one place.</p>
          <ul className="mt-8 space-y-3 text-sm text-navy-200">
            {[[LuZap, 'Conflict-aware automatic assigning with explainable scores'], [LuCalendarCheck, 'Live availability and crew confirmations'], [LuShieldCheck, 'Role-based access, audit trails and youth safeguarding']].map(([I, t]: any) => (
              <li key={t} className="flex items-center gap-3"><span className="flex size-8 items-center justify-center rounded-lg bg-white/8"><I className="size-4 text-brand-200" /></span>{t}</li>
            ))}
          </ul>
        </div>
        <Pitch />
      </div>
      <div className="flex items-center justify-center bg-white px-5 py-10 dark:bg-navy-950">
        <div className="w-full max-w-[400px]">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden"><img src="/logo.svg" alt="" className="size-9" /><span className="font-display text-lg font-semibold">RefereeHQ</span></div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-slate-500">{subtitle}</p>}
          <div className="mt-7">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { refresh, publicInfo, mfaRequired } = useAuth();
  const navigate = useNavigate();
  const params = useQueryParams();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mfa, setMfa] = useState(mfaRequired);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      if (mfa) await post('/api/auth/mfa', { code });
      else {
        const r = await post('/api/auth/login', { username, password });
        if (r.mfaRequired) { setCsrf(r.csrf); setMfa(true); setBusy(false); return; }
      }
      await refresh();
      navigate(params.get('next') || '/', { replace: true });
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <AuthLayout title={mfa ? 'Two-factor verification' : 'Sign in'} subtitle={mfa ? 'Enter the 6-digit code from your authenticator app.' : `Welcome back to ${publicInfo?.org?.name ?? 'RefereeHQ'}.`}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {err && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">{err}</div>}
        {mfa ? (
          <Field label="Authentication code"><Input autoFocus inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" maxLength={8} /></Field>
        ) : (
          <>
            <Field label="Username or email"><Input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required /></Field>
            <Field label={<span className="flex justify-between"><span>Password</span><Link to="/forgot-password" className="font-medium text-brand-600 hover:underline">Forgot password?</Link></span>}>
              <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
          </>
        )}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} icon={mfa ? LuKeyRound : LuLogIn}>{mfa ? 'Verify' : 'Sign in'}</Button>
      </form>
      {!mfa && publicInfo?.registration && <p className="mt-6 text-center text-sm text-slate-500">New official? <Link to="/register" className="link">Create an account</Link></p>}
      {publicInfo?.demo && !mfa && (
        <div className="mt-8 rounded-xl border border-dashed border-slate-300 p-4 text-xs text-slate-500 dark:border-white/15">
          <p className="mb-2 font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">Demonstration accounts</p>
          <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono">
            {[['anderson.shimkus', 'admin', 'Super Administrator'], ['assignor.demo', 'referee123', 'Assignor'], ['referee.demo', 'referee123', 'Referee'], ['mentor.demo', 'referee123', 'Mentor / Assessor'], ['league.demo', 'referee123', 'League Admin']].map(([u, p, r]) => (
              <React.Fragment key={u}><button type="button" className="text-left text-brand-600 hover:underline" onClick={() => { setUsername(u); setPassword(p); }}>{u}</button><span className="font-sans">{r}</span></React.Fragment>
            ))}
          </div>
          <p className="mt-2">Development credentials only — disabled in production.</p>
        </div>
      )}
    </AuthLayout>
  );
}

export function RegisterPage() {
  const [f, setF] = useState({ first_name: '', last_name: '', username: '', email: '', password: '', city: '', state: 'AZ', birth_year: '' });
  const [err, setErr] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [done, setDone] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null); setFields({}); setBusy(true);
    try { setDone(await post('/api/auth/register', { ...f, birth_year: Number(f.birth_year) || 0 })); }
    catch (e: any) { setErr(e.message); setFields((e as ApiError).details?.fields ?? {}); } finally { setBusy(false); }
  };
  if (done) return (
    <AuthLayout title="Check your email" subtitle={done.message}>
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-200"><LuMailCheck className="mb-2 size-5" />We sent a verification link. After verifying, an administrator will review your registration.</div>
      {done.devVerificationLink && <p className="mt-4 text-xs text-slate-500">Email delivery is simulated in this environment. <Link className="link" to={done.devVerificationLink}>Open the verification link</Link></p>}
      <Link to="/login" className="mt-6 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><LuArrowLeft className="size-4" />Back to sign in</Link>
    </AuthLayout>
  );
  const years = Array.from({ length: 70 }, (_, i) => new Date().getFullYear() - 10 - i);
  return (
    <AuthLayout title="Create your official account" subtitle="Register as a referee. Your account is activated after email verification and administrator approval.">
      <form onSubmit={submit} className="grid grid-cols-2 gap-3" noValidate>
        {err && <div role="alert" className="col-span-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">{err}</div>}
        <Field label="First name" error={fields.first_name}><Input value={f.first_name} onChange={set('first_name')} required autoComplete="given-name" /></Field>
        <Field label="Last name" error={fields.last_name}><Input value={f.last_name} onChange={set('last_name')} required autoComplete="family-name" /></Field>
        <Field label="Username" error={fields.username} className="col-span-2"><Input value={f.username} onChange={set('username')} required autoComplete="username" /></Field>
        <Field label="Email" error={fields.email} className="col-span-2"><Input type="email" value={f.email} onChange={set('email')} required autoComplete="email" /></Field>
        <Field label="Password" hint="At least 8 characters" error={fields.password} className="col-span-2"><Input type="password" value={f.password} onChange={set('password')} required autoComplete="new-password" /></Field>
        <Field label="City"><Input value={f.city} onChange={set('city')} /></Field>
        <Field label="State"><Input value={f.state} maxLength={2} onChange={set('state')} /></Field>
        <Field label="Birth year" hint="Officials under 18 receive youth safeguarding protections." className="col-span-2">
          <Select value={f.birth_year} onChange={set('birth_year')}><option value="">Select…</option>{years.map((y) => <option key={y}>{y}</option>)}</Select>
        </Field>
        <Button type="submit" variant="primary" size="lg" className="col-span-2 mt-2" loading={busy}>Create account</Button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-500">Already registered? <Link to="/login" className="link">Sign in</Link></p>
    </AuthLayout>
  );
}

export function VerifyEmailPage() {
  const params = useQueryParams();
  const [state, setState] = useState<'idle' | 'ok' | 'err'>('idle');
  const [msg, setMsg] = useState('');
  React.useEffect(() => {
    post('/api/auth/verify-email', { token: params.get('token') || '' })
      .then((r) => { setState('ok'); setMsg(r.approvalRequired ? 'Your email is verified. An administrator will approve your account shortly.' : 'Your email is verified. You can sign in now.'); })
      .catch((e) => { setState('err'); setMsg(e.message); });
  }, [params]);
  return (
    <AuthLayout title={state === 'idle' ? 'Verifying…' : state === 'ok' ? 'Email verified' : 'Verification failed'} subtitle={msg}>
      <Link to="/login" className="inline-flex items-center gap-1 text-sm font-medium text-brand-600"><LuArrowLeft className="size-4" />Go to sign in</Link>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <AuthLayout title="Reset your password" subtitle="Enter your email or username and we'll send a reset link.">
      {res ? (
        <div className="space-y-4 text-sm">
          <p className="rounded-lg bg-slate-50 p-3 text-slate-600 dark:bg-white/5 dark:text-slate-300">{res.message}</p>
          {res.devResetLink && <p className="text-xs text-slate-500">Email delivery is simulated here. <Link className="link" to={res.devResetLink}>Open the reset link</Link></p>}
        </div>
      ) : (
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null); try { setRes(await post('/api/auth/forgot-password', { email })); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } }}>
          {err && <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
          <Field label="Email or username"><Input autoFocus value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>Send reset link</Button>
        </form>
      )}
      <Link to="/login" className="mt-6 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><LuArrowLeft className="size-4" />Back to sign in</Link>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const params = useQueryParams();
  const navigate = useNavigate();
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <AuthLayout title="Choose a new password" subtitle="All other sessions will be signed out.">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setErr(null);
        if (pw !== pw2) { setErr('Passwords do not match.'); return; }
        setBusy(true);
        try { await post('/api/auth/reset-password', { token: params.get('token'), password: pw }); navigate('/login?reset=1'); }
        catch (e: any) { setErr(e.message); } finally { setBusy(false); }
      }}>
        {err && <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
        <Field label="New password"><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Field label="Confirm password"><Input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>Update password</Button>
      </form>
    </AuthLayout>
  );
}
