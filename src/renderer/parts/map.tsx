import { memo, useEffect, useRef } from 'react';
import type { MapEntry } from '../../shared/types';

/** Draws the tiles that are in the map file, one square each. A map that could not be read shows a labelled placeholder, never made-up terrain. */
const COLORS: Record<string, string> = { '.': '#221725', '#': '#7a6b86', d: '#4d3640', m: '#e8d44a', a: '#fcc00d', b: '#c91c7e', c: '#8f7ff0' };
export const MapThumb = memo(function MapThumb({ map, size }: { map: MapEntry | null | undefined; size: number }) {
  const r = useRef<HTMLCanvasElement>(null), g = map?.grid ?? null, w = map?.width ?? 1, h = map?.height ?? 1, dpr = window.devicePixelRatio || 1;
  // edges of tiles are rounded to device pixels, which keeps them crisp at any size
  const px = size * dpr / Math.max(w, h), W = Math.max(1, Math.round(px * w)), H = Math.max(1, Math.round(px * h));
  useEffect(() => {
    const c = r.current?.getContext('2d'); if (!c || !g) return; c.fillStyle = COLORS['.']; c.fillRect(0, 0, W, H);
    const box = (x: number, y: number, grow: number) => { const x0 = Math.round((x - grow) * px), y0 = Math.round((y - grow) * px); c.fillRect(x0, y0, Math.max(1, Math.round((x + 1 + grow) * px) - x0), Math.max(1, Math.round((y + 1 + grow) * px) - y0)); };
    for (const pass of ['#d', 'mabc']) for (let i = 0; i < g.length; i++) {
      const t = g[i]; if (t === '.' || !pass.includes(t)) continue;
      c.fillStyle = COLORS[t] ?? COLORS['.']; box(i % w, h - 1 - Math.floor(i / w), pass === '#d' ? 0 : t === 'm' ? Math.max(0, ((size < 50 ? 2 : 3) / px - 1) / 2) : Math.max(size < 50 ? .5 : 1, ((size < 50 ? 4 : 6) / px - 1) / 2));
    }
  }, [g, W, H, w, h, px, size]);
  if (!g) return <div className="nomap" style={{ width: size, height: size }} data-tip={map?.problem ?? 'This map is no longer in the project'}>{size > 60 ? 'no preview' : '?'}</div>;
  const art = <canvas ref={r} className="map" width={W} height={H} style={{ width: W / dpr, height: H / dpr }} role="img" aria-label={`Map ${map!.name}, ${w} by ${h}`} />;
  return size <= 40 ? <span className="thumb" style={{ width: size, height: size }}>{art}</span> : art;
});
export const MapLegend = () => <div className="legend">{[['#', 'wall'], ['d', 'dirt'], ['m', 'cheese mine'], ['a', 'Team A start'], ['b', 'Team B start'], ['c', 'cat']].map(([k, t]) => <span key={k}><i style={{ background: COLORS[k], width: 9, height: 9, borderRadius: 2 }} />{t}</span>)}</div>;
