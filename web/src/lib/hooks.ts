import { useCallback, useEffect, useRef, useState } from 'react';
import { get, ApiError } from './api';
import { on } from './realtime';

/**
 * Fetch JSON from the API. Re-fetches when `path` changes, and (optionally) when realtime
 * "data" events arrive for any of the given entity names.
 */
export function useApi<T = any>(path: string | null, opts: { live?: string[]; keepPrevious?: boolean } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState<boolean>(!!path);
  const [tick, setTick] = useState(0);
  const ctrl = useRef<AbortController | null>(null);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!path) { setLoading(false); return; }
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setLoading(true);
    if (!opts.keepPrevious && tick === 0) setData(null);
    get<T>(path, c.signal).then((d) => { if (!c.signal.aborted) { setData(d); setError(null); } })
      .catch((e) => { if (!c.signal.aborted && e.name !== 'AbortError') setError(e instanceof ApiError ? e : new ApiError(0, e.message)); })
      .finally(() => { if (!c.signal.aborted) setLoading(false); });
    return () => c.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tick]);
  useEffect(() => {
    if (!opts.live?.length) return;
    let timer: any = null;
    const offs = opts.live.map((e) => on(`data:${e}`, () => { clearTimeout(timer); timer = setTimeout(() => setTick((t) => t + 1), 400); }));
    return () => { offs.forEach((f) => f()); clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [(opts.live || []).join(',')]);
  return { data, error, loading, reload, setData };
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export function useLocalStorage<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try { const s = localStorage.getItem(key); return s ? (JSON.parse(s) as T) : initial; } catch { return initial; }
  });
  const set = useCallback((x: T) => { setV(x); try { localStorage.setItem(key, JSON.stringify(x)); } catch { /* ignore */ } }, [key]);
  return [v, set];
}

export function useMediaQuery(q: string) {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => { const mq = window.matchMedia(q); const f = () => setM(mq.matches); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f); }, [q]);
  return m;
}

export function useOnClickOutside(ref: React.RefObject<HTMLElement | null>, fn: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) fn(); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') fn(); };
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [ref, fn, active]);
}
