import React, { useEffect, useMemo, useRef, useState } from 'react';
import { scaleBand, scaleLinear, scalePoint } from 'd3-scale';
import { line, area, arc, pie, curveMonotoneX } from 'd3-shape';
import { cx } from '../lib/format';

export const PALETTE = ['#2563eb', '#16a34a', '#ea8a0c', '#7c3aed', '#0891b2', '#dc2626', '#db2777', '#65a30d', '#475569', '#ca8a04'];

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((e) => setW(Math.max(200, Math.floor(e[0].contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}
const niceNum = (v: number, fmt?: (v: number) => string) => (fmt ? fmt(v) : Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `${Math.round(v * 10) / 10}`);

export interface Series { key: string; label: string; color?: string }
interface Base { data: any[]; x: string; series: Series[]; height?: number; format?: (v: number) => string; xFormat?: (v: any) => string; className?: string; empty?: string }

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
      {series.map((s, i) => <span key={s.key} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: s.color ?? PALETTE[i] }} />{s.label}</span>)}
    </div>
  );
}
function Tip({ tip }: { tip: { x: number; y: number; title: string; rows: { label: string; value: string; color: string }[] } | null }) {
  if (!tip) return null;
  return (
    <div className="pointer-events-none absolute z-10 min-w-[140px] -translate-x-1/2 -translate-y-full rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-pop dark:border-white/10 dark:bg-navy-850" style={{ left: tip.x, top: tip.y - 8 }}>
      <p className="mb-1 font-semibold text-slate-800 dark:text-white">{tip.title}</p>
      {tip.rows.map((r) => <p key={r.label} className="flex items-center justify-between gap-3 text-slate-600 dark:text-slate-300"><span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: r.color }} />{r.label}</span><b className="tabular">{r.value}</b></p>)}
    </div>
  );
}
function NoData({ height, text }: { height: number; text?: string }) {
  return <div className="flex items-center justify-center text-sm text-slate-400" style={{ height }}>{text ?? 'No data for this period'}</div>;
}

export function BarChart({ data, x, series, height = 240, format, xFormat, stacked, horizontal, className, empty }: Base & { stacked?: boolean; horizontal?: boolean }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<any>(null);
  if (!data?.length) return <div ref={ref} className={className}><NoData height={height} text={empty} /></div>;
  if (horizontal) {
    const m = { l: 120, r: 48, t: 4, b: 4 };
    const rowH = 26;
    const h = data.length * rowH + m.t + m.b;
    const max = Math.max(1, ...data.map((d) => series.reduce((s, se) => s + Number(d[se.key] || 0), 0)));
    const xs = scaleLinear().domain([0, max]).range([0, Math.max(50, width - m.l - m.r)]);
    return (
      <div ref={ref} className={cx('relative', className)}>
        <svg width={width} height={h} role="img">
          {data.map((d, i) => {
            let acc = 0;
            return (
              <g key={i} transform={`translate(0,${m.t + i * rowH})`}>
                <text x={m.l - 8} y={rowH / 2} dy="0.32em" textAnchor="end" className="fill-slate-600 text-[11px] dark:fill-slate-300">{String(xFormat ? xFormat(d[x]) : d[x]).slice(0, 18)}</text>
                {series.map((s, si) => { const v = Number(d[s.key] || 0); const r = <rect key={s.key} x={m.l + xs(acc)} y={5} width={Math.max(0, xs(v))} height={rowH - 10} rx={3} fill={s.color ?? d.color ?? PALETTE[si]} />; acc += v; return r; })}
                <text x={m.l + xs(acc) + 6} y={rowH / 2} dy="0.32em" className="fill-slate-500 text-[11px] tabular">{niceNum(acc, format)}</text>
              </g>
            );
          })}
        </svg>
        <Legend series={series} />
      </div>
    );
  }
  const m = { l: 44, r: 8, t: 10, b: 28 };
  const iw = width - m.l - m.r, ih = height - m.t - m.b;
  const xb = scaleBand<string>().domain(data.map((d) => String(d[x]))).range([0, iw]).padding(0.28);
  const max = Math.max(1, ...data.map((d) => (stacked ? series.reduce((s, se) => s + Number(d[se.key] || 0), 0) : Math.max(...series.map((se) => Number(d[se.key] || 0))))));
  const y = scaleLinear().domain([0, max]).nice().range([ih, 0]);
  const inner = stacked ? scaleBand<string>().domain(['all']).range([0, xb.bandwidth()]) : scaleBand<string>().domain(series.map((s) => s.key)).range([0, xb.bandwidth()]).padding(0.1);
  const every = Math.ceil(data.length / Math.max(1, Math.floor(iw / 64)));
  return (
    <div ref={ref} className={cx('relative', className)} onMouseLeave={() => setTip(null)}>
      <svg width={width} height={height} role="img">
        <g transform={`translate(${m.l},${m.t})`}>
          {y.ticks(4).map((t) => <g key={t} transform={`translate(0,${y(t)})`}><line x2={iw} className="stroke-slate-200 dark:stroke-white/8" strokeDasharray={t ? '3 3' : undefined} /><text x={-8} dy="0.32em" textAnchor="end" className="fill-slate-400 text-[10.5px] tabular">{niceNum(t, format)}</text></g>)}
          {data.map((d, i) => {
            const x0 = xb(String(d[x]))!;
            let acc = 0;
            return (
              <g key={i} transform={`translate(${x0},0)`} onMouseMove={(e) => {
                const rect = (ref.current as HTMLDivElement).getBoundingClientRect();
                setTip({ x: e.clientX - rect.left, y: e.clientY - rect.top, title: xFormat ? xFormat(d[x]) : String(d[x]), rows: series.map((s, si) => ({ label: s.label, value: niceNum(Number(d[s.key] || 0), format), color: s.color ?? d.color ?? PALETTE[si] })) });
              }}>
                <rect x={-2} y={0} width={xb.bandwidth() + 4} height={ih} fill="transparent" />
                {series.map((s, si) => {
                  const v = Number(d[s.key] || 0);
                  const color = s.color ?? (series.length === 1 && d.color ? d.color : PALETTE[si]);
                  if (stacked) { const y1 = y(acc), y2 = y(acc + v); acc += v; return <rect key={s.key} x={0} y={y2} width={xb.bandwidth()} height={Math.max(0, y1 - y2)} fill={color} rx={si === series.length - 1 ? 3 : 0} />; }
                  return <rect key={s.key} x={inner(s.key)} y={y(v)} width={inner.bandwidth()} height={Math.max(0, ih - y(v))} rx={3} fill={color} />;
                })}
                {i % every === 0 && <text x={xb.bandwidth() / 2} y={ih + 16} textAnchor="middle" className="fill-slate-500 text-[10.5px]">{String(xFormat ? xFormat(d[x]) : d[x]).slice(0, 12)}</text>}
              </g>
            );
          })}
        </g>
      </svg>
      <Tip tip={tip} />
      <Legend series={series} />
    </div>
  );
}

export function LineChart({ data, x, series, height = 240, format, xFormat, area: showArea = true, className, yMax, empty }: Base & { area?: boolean; yMax?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  if (!data?.length) return <div ref={ref} className={className}><NoData height={height} text={empty} /></div>;
  const m = { l: 44, r: 12, t: 10, b: 28 };
  const iw = width - m.l - m.r, ih = height - m.t - m.b;
  const xs = scalePoint<string>().domain(data.map((d) => String(d[x]))).range([0, iw]).padding(0.3);
  const max = yMax ?? Math.max(1, ...data.flatMap((d) => series.map((s) => Number(d[s.key] || 0))));
  const y = scaleLinear().domain([0, max]).nice().range([ih, 0]);
  const every = Math.ceil(data.length / Math.max(1, Math.floor(iw / 70)));
  const tip = hover != null ? { x: m.l + xs(String(data[hover][x]))!, y: m.t + Math.min(...series.map((s) => y(Number(data[hover][s.key] || 0)))), title: xFormat ? xFormat(data[hover][x]) : String(data[hover][x]), rows: series.map((s, i) => ({ label: s.label, value: data[hover][s.key] == null ? '—' : niceNum(Number(data[hover][s.key]), format), color: s.color ?? PALETTE[i] })) } : null;
  return (
    <div ref={ref} className={cx('relative', className)}>
      <svg width={width} height={height} role="img" onMouseLeave={() => setHover(null)} onMouseMove={(e) => {
        const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
        const px = e.clientX - r.left - m.l;
        let best = 0, bd = Infinity;
        data.forEach((d, i) => { const dx = Math.abs(xs(String(d[x]))! - px); if (dx < bd) { bd = dx; best = i; } });
        setHover(best);
      }}>
        <defs>{series.map((s, i) => <linearGradient key={s.key} id={`g-${s.key}-${i}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={s.color ?? PALETTE[i]} stopOpacity={0.22} /><stop offset="1" stopColor={s.color ?? PALETTE[i]} stopOpacity={0} /></linearGradient>)}</defs>
        <g transform={`translate(${m.l},${m.t})`}>
          {y.ticks(4).map((t) => <g key={t} transform={`translate(0,${y(t)})`}><line x2={iw} className="stroke-slate-200 dark:stroke-white/8" strokeDasharray={t ? '3 3' : undefined} /><text x={-8} dy="0.32em" textAnchor="end" className="fill-slate-400 text-[10.5px] tabular">{niceNum(t, format)}</text></g>)}
          {series.map((s, i) => {
            const pts = data.map((d) => [xs(String(d[x]))!, d[s.key] == null ? null : y(Number(d[s.key]))] as [number, number | null]).filter((p) => p[1] != null) as [number, number][];
            const c = s.color ?? PALETTE[i];
            return (
              <g key={s.key}>
                {showArea && i === 0 && <path d={area<[number, number]>().x((p) => p[0]).y0(ih).y1((p) => p[1]).curve(curveMonotoneX)(pts) ?? ''} fill={`url(#g-${s.key}-${i})`} />}
                <path d={line<[number, number]>().x((p) => p[0]).y((p) => p[1]).curve(curveMonotoneX)(pts) ?? ''} fill="none" stroke={c} strokeWidth={2.2} strokeLinecap="round" />
                {hover != null && data[hover][s.key] != null && <circle cx={xs(String(data[hover][x]))} cy={y(Number(data[hover][s.key]))} r={4} fill="white" stroke={c} strokeWidth={2} />}
              </g>
            );
          })}
          {hover != null && <line x1={xs(String(data[hover][x]))} x2={xs(String(data[hover][x]))} y2={ih} className="stroke-slate-300 dark:stroke-white/20" strokeDasharray="3 3" />}
          {data.map((d, i) => i % every === 0 && <text key={i} x={xs(String(d[x]))} y={ih + 16} textAnchor="middle" className="fill-slate-500 text-[10.5px]">{String(xFormat ? xFormat(d[x]) : d[x]).slice(0, 12)}</text>)}
        </g>
      </svg>
      <Tip tip={tip} />
      <Legend series={series} />
    </div>
  );
}

export function DonutChart({ data, label = 'label', value = 'value', height = 200, center, format, className }: { data: any[]; label?: string; value?: string; height?: number; center?: React.ReactNode; format?: (v: number) => string; className?: string }) {
  const total = data.reduce((s, d) => s + Number(d[value] || 0), 0);
  const [hover, setHover] = useState<number | null>(null);
  const arcs = useMemo(() => pie<any>().value((d) => Number(d[value] || 0)).sort(null).padAngle(0.012)(data), [data, value]);
  if (!total) return <NoData height={height} />;
  const r = height / 2;
  const a = arc<any>().innerRadius(r * 0.62).outerRadius(r - 2).cornerRadius(3);
  return (
    <div className={cx('flex flex-wrap items-center gap-5', className)}>
      <svg width={height} height={height} role="img" className="shrink-0">
        <g transform={`translate(${r},${r})`}>
          {arcs.map((d, i) => <path key={i} d={a(d) ?? ''} fill={data[i].color ?? PALETTE[i % PALETTE.length]} opacity={hover == null || hover === i ? 1 : 0.35} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />)}
          <text textAnchor="middle" dy="-0.1em" className="fill-slate-900 font-display text-xl font-semibold tabular dark:fill-white">{hover != null ? (format ? format(Number(data[hover][value])) : data[hover][value]) : center ?? (format ? format(total) : total)}</text>
          <text textAnchor="middle" dy="1.4em" className="fill-slate-500 text-[10.5px]">{hover != null ? String(data[hover][label]).slice(0, 22) : 'Total'}</text>
        </g>
      </svg>
      <ul className="min-w-[160px] flex-1 space-y-1.5 text-xs">
        {data.map((d, i) => (
          <li key={i} className="flex items-center justify-between gap-3" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <span className="inline-flex min-w-0 items-center gap-2 text-slate-600 dark:text-slate-300"><span className="size-2.5 shrink-0 rounded-sm" style={{ background: d.color ?? PALETTE[i % PALETTE.length] }} /><span className="truncate">{d[label]}</span></span>
            <span className="tabular font-semibold text-slate-800 dark:text-slate-100">{format ? format(Number(d[value])) : d[value]} <span className="font-normal text-slate-400">{Math.round((Number(d[value]) / total) * 100)}%</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Sparkline({ values, color = '#2563eb', width = 90, height = 26 }: { values: number[]; color?: string; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const xs = scaleLinear().domain([0, values.length - 1]).range([2, width - 2]);
  const ys = scaleLinear().domain([Math.min(...values), Math.max(...values) || 1]).range([height - 2, 2]);
  return <svg width={width} height={height}><path d={line<number>().x((_, i) => xs(i)).y((v) => ys(v)).curve(curveMonotoneX)(values) ?? ''} fill="none" stroke={color} strokeWidth={1.8} /></svg>;
}
