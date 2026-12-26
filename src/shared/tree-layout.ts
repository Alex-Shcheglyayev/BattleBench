import type { Lane, Tree, Version } from './types';

/**
 * Places the version tree: the original on top in the middle, one column for each lane below. The row of a version is its distance from the
 * original, so a child is always one row below its parent and a line never runs behind another version. Lanes say nothing about ancestry.
 */
export const NODE = { w: 176, h: 58, gapX: 18, gapY: 54, pad: 14, head: 28, laneGap: 10 };
export interface PlacedNode { v: Version; x: number; y: number; row: number; children: number; hidden: number }
export interface PlacedLane { lane: Lane | null; x: number; w: number }
export interface PlacedEdge { from: string; to: string; d: string; x: number; y: number }
export interface Layout { nodes: PlacedNode[]; lanes: PlacedLane[]; edges: PlacedEdge[]; stubs: { id: string; x: number; y: number }[]; width: number; height: number; laneTop: number }

export function descendants(versions: Version[], id: string): Set<string> { const kids = childrenOf(versions), out = new Set<string>(), go = (i: string) => { for (const c of kids.get(i) ?? []) if (!out.has(c.id)) { out.add(c.id); go(c.id); } }; go(id); return out; }
function childrenOf(versions: Version[]) { const m = new Map<string, Version[]>(); for (const v of versions) if (v.parentId) m.set(v.parentId, [...(m.get(v.parentId) ?? []), v]); return m; }

export function layout(tree: Tree, open: Set<string> = new Set()): Layout {
  const kids = childrenOf(tree.versions), roots = tree.versions.filter(v => !v.parentId), row = new Map<string, number>(), shown: Version[] = [], hidden = new Map<string, number>();
  const visit = (v: Version, r: number) => { if (row.has(v.id)) return; row.set(v.id, r); shown.push(v); if (v.collapsed && !open.has(v.id)) { hidden.set(v.id, descendants(tree.versions, v.id).size); return; } for (const c of kids.get(v.id) ?? []) visit(c, r + 1); };
  for (const v of roots) visit(v, v.parentState === 'original' ? 0 : 1);
  const original = shown.find(v => v.parentState === 'original') ?? null, inLane = (v: Version) => tree.lanes.some(l => l.id === v.laneId) ? v.laneId : null, cols = new Map<string, number>(), used = new Set<string>(), wide = new Map<string | null, number>();
  for (let r = 1, rest = shown.filter(v => v !== original); rest.length; r++) {
    const now = rest.filter(v => row.get(v.id) === r); rest = rest.filter(v => row.get(v.id) !== r);
    const want = (v: Version) => { const p = v.parentId ? shown.find(x => x.id === v.parentId) : null; return p && p !== original && inLane(p) === inLane(v) ? cols.get(p.id)! : -1; };
    for (const v of [...now].sort((a, b) => (want(a) < 0 ? 1 : 0) - (want(b) < 0 ? 1 : 0) || want(a) - want(b))) { const l = inLane(v), w = Math.max(0, want(v)); let c = w; for (let k = 0; used.has(`${l}|${r}|${c}`); k++) { const t = w + (k % 2 ? -1 : 1) * (Math.floor(k / 2) + 1); c = t >= 0 ? t : w + k + 1; } used.add(`${l}|${r}|${c}`); cols.set(v.id, c); wide.set(l, Math.max(wide.get(l) ?? 1, c + 1)); }
  }
  const lanes: PlacedLane[] = [], laneTop = NODE.h + 40, body = laneTop + NODE.head + 26, x0 = new Map<string | null, number>(); let x = 0;
  for (const l of [...tree.lanes, ...(shown.some(v => v !== original && inLane(v) === null) ? [null] : [])]) { const id = l?.id ?? null, n = wide.get(id) ?? 1, w = NODE.pad * 2 + n * NODE.w + (n - 1) * NODE.gapX; lanes.push({ lane: l, x, w }); x0.set(id, x + NODE.pad); x += w + NODE.laneGap; }
  const width = Math.max(NODE.w, x - NODE.laneGap), at = new Map<string, { x: number; y: number }>();
  for (const v of shown) at.set(v.id, v === original ? { x: width / 2 - NODE.w / 2, y: 0 } : { x: x0.get(inLane(v))! + cols.get(v.id)! * (NODE.w + NODE.gapX), y: body + (row.get(v.id)! - 1) * (NODE.h + NODE.gapY) });
  const edges: PlacedEdge[] = [], perRow = new Map<number, string[]>(); for (const v of shown) if (!hidden.has(v.id) && kids.get(v.id)?.length) perRow.set(row.get(v.id)!, [...(perRow.get(row.get(v.id)!) ?? []), v.id]);
  for (const [r, ps] of perRow) ps.sort((a, b) => at.get(a)!.x - at.get(b)!.x).forEach((p, track) => {
    const a = at.get(p)!, mid = a.x + NODE.w / 2, y1 = a.y + NODE.h, cs = kids.get(p)!.map(c => ({ c, cx: at.get(c.id)!.x + NODE.w / 2, cy: at.get(c.id)!.y })).sort((p1, p2) => p1.cx - p2.cx), space = (r === 0 ? 40 : NODE.gapY) - 22, bend = y1 + 11 + (ps.length > 1 ? track * space / (ps.length - 1) : space / 2);
    const left = cs.filter(k => k.cx < mid - 1), right = cs.filter(k => k.cx > mid + 1), step = Math.min(16, 70 / Math.max(1, left.length, right.length));
    for (const k of cs) { const li = left.indexOf(k), ri = right.indexOf(k), sx = li >= 0 ? mid - (li + 1) * step : ri >= 0 ? mid + (right.length - ri) * step : mid, dir = Math.sign(k.cx - sx), q = Math.min(7, Math.abs(k.cx - sx) / 2, bend - y1, 9), lane = bend;
      edges.push({ from: p, to: k.c.id, x: k.cx, y: k.cy, d: dir === 0 || Math.abs(k.cx - sx) < 1 ? `M${sx} ${y1}V${k.cy}` : `M${sx} ${y1}V${lane - q}Q${sx} ${lane} ${sx + dir * q} ${lane}H${k.cx - dir * q}Q${k.cx} ${lane} ${k.cx} ${lane + q}V${k.cy}` }); }
  });
  const deepest = Math.max(1, ...shown.map(v => row.get(v.id)!));
  return { nodes: shown.map(v => ({ v, ...at.get(v.id)!, row: row.get(v.id)!, children: kids.get(v.id)?.length ?? 0, hidden: hidden.get(v.id) ?? 0 })), lanes, edges, stubs: shown.filter(v => v.parentState === 'unknown').map(v => ({ id: v.id, x: at.get(v.id)!.x + NODE.w / 2, y: at.get(v.id)!.y })), width, laneTop, height: body + deepest * (NODE.h + NODE.gapY) - NODE.gapY + 24 };
}
