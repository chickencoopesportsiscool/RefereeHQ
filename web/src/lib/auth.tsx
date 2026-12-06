import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { get, post, setCsrf, onUnauthorized } from './api';
import { setLocale } from './format';
import { connect, disconnect } from './realtime';

export interface Me {
  user: any;
  permissions: string[];
  csrf: string;
  org: { name: string; timezone: string; currency: string; logo: string | null; contact_email: string };
  branding: any;
  demo: boolean;
}
interface AuthState {
  me: Me | null;
  loading: boolean;
  mfaRequired: boolean;
  publicInfo: any;
  can: (p: string | string[]) => boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}
const Ctx = createContext<AuthState>(null as any);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [mfaRequired, setMfa] = useState(false);
  const [publicInfo, setPublic] = useState<any>(null);
  const refresh = useCallback(async () => {
    try {
      const r = await get<any>('/api/auth/me');
      if (r?.user) {
        setMe(r); setCsrf(r.csrf); setLocale(r.org?.timezone, r.org?.currency); setMfa(false); connect();
        document.documentElement.style.setProperty('--color-brand-600', r.branding?.primary_color || '#2563eb');
      } else { setMe(null); setMfa(!!r?.mfaRequired); if (r?.mfaRequired) setCsrf(r.csrf); setPublic(r); disconnect(); }
    } catch { setMe(null); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => onUnauthorized(() => { setMe(null); disconnect(); }), []);
  const can = useCallback((p: string | string[]) => {
    if (!me) return false;
    const list = Array.isArray(p) ? p : [p];
    return list.some((x) => me.permissions.includes(x));
  }, [me]);
  const logout = useCallback(async () => {
    try { await post('/api/auth/logout'); } catch { /* ignore */ }
    disconnect(); setMe(null); setCsrf('');
    window.history.pushState(null, '', '/login'); window.dispatchEvent(new PopStateEvent('popstate'));
    refresh();
  }, [refresh]);
  return <Ctx.Provider value={{ me, loading, mfaRequired, publicInfo, can, refresh, logout }}>{children}</Ctx.Provider>;
}
export function useAuth() { return useContext(Ctx); }
