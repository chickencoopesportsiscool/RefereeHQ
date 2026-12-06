import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

interface Loc { path: string; search: string }
const Ctx = createContext<{ loc: Loc; navigate: (to: string, opts?: { replace?: boolean }) => void }>({ loc: { path: '/', search: '' }, navigate: () => {} });

const blockers = new Set<() => boolean>();
export function useBlockNavigation(when: boolean, message = 'You have unsaved changes. Leave this page?') {
  useEffect(() => {
    if (!when) return;
    const fn = () => window.confirm(message);
    blockers.add(fn);
    const before = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', before);
    return () => { blockers.delete(fn); window.removeEventListener('beforeunload', before); };
  }, [when, message]);
}

export function RouterProvider({ children }: { children: React.ReactNode }) {
  const read = () => ({ path: window.location.pathname, search: window.location.search });
  const [loc, setLoc] = useState<Loc>(read);
  useEffect(() => {
    const on = () => setLoc(read());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const navigate = useCallback((to: string, opts: { replace?: boolean } = {}) => {
    for (const b of blockers) if (!b()) return;
    if (opts.replace) window.history.replaceState(null, '', to); else window.history.pushState(null, '', to);
    setLoc(read());
    if (!opts.replace && !to.includes('#')) window.scrollTo({ top: 0 });
  }, []);
  const value = useMemo(() => ({ loc, navigate }), [loc, navigate]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLocation() { return useContext(Ctx).loc; }
export function useNavigate() { return useContext(Ctx).navigate; }

/** URL-backed state so filters survive refreshes and can be shared. */
export function useQueryState(key: string, def = ''): [string, (v: string) => void] {
  const { loc, navigate } = useContext(Ctx);
  const val = new URLSearchParams(loc.search).get(key) ?? def;
  const set = useCallback((v: string) => {
    const u = new URLSearchParams(window.location.search);
    if (v === '' || v === def) u.delete(key); else u.set(key, v);
    if (key !== 'page') u.delete('page');
    const s = u.toString();
    navigate(window.location.pathname + (s ? `?${s}` : ''), { replace: true });
  }, [key, def, navigate]);
  return [val, set];
}
export function useQueryParams() {
  const { loc } = useContext(Ctx);
  return useMemo(() => new URLSearchParams(loc.search), [loc.search]);
}

export function match(pattern: string, path: string): Record<string, string> | null {
  const keys: string[] = [];
  const re = new RegExp('^' + pattern.replace(/\/:([a-zA-Z_]+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
  const m = re.exec(path);
  if (!m) return null;
  return Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
}

export function Link({ to, children, className, onClick, title, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const navigate = useNavigate();
  return (
    <a href={to} className={className} title={title} {...rest}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || rest.target) return;
        e.preventDefault();
        navigate(to);
      }}>
      {children}
    </a>
  );
}
