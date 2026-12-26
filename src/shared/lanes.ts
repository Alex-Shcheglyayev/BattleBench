import type { BotEntry, Lane, Tree } from './types';

/** One card on the lanes page: a version with its clean and its debug build. */
export interface VersionCard { id: string; name: string; builds: BotEntry[]; laneId: string | null; parent: string | null; original: boolean; saved: boolean; order: number | null; hidden: boolean }
export interface VersionLanes { tops: VersionCard[]; lanes: { lane: Lane; cards: VersionCard[] }[]; loose: VersionCard[]; rivals: VersionCard[]; hidden: VersionCard[]; all: VersionCard[] }

const rank = (s: string) => s.replace('#?', '#9999'), order = (a: VersionCard, b: VersionCard) => rank(a.name).localeCompare(rank(b.name), undefined, { numeric: true, sensitivity: 'base' });

/** Sorts all bots into lanes. A version stands below the one it was built on; the rest follows the names. */
export function family(bots: BotEntry[], tree: Tree): VersionLanes {
  const own = bots.filter(b => b.kind !== 'saved' && b.language !== 'python'), names = new Set(own.map(b => `${b.root}|${b.package}`)), twin = (b: BotEntry) => { const p = b.package.replace(/_debug$/i, ''); return p !== b.package && names.has(`${b.root}|${p}`) ? p : b.package; };
  const groups = new Map<string, BotEntry[]>(); for (const b of own) { const k = `${b.kind}|${b.root}|${twin(b)}`; groups.set(k, [...(groups.get(k) ?? []), b]); }
  const places = tree.places ?? {}, lane = (i: string | null) => tree.lanes.some(l => l.id === i) ? i : null, seen = new Set(own.map(b => b.contentHash));
  const cards: VersionCard[] = [...groups.values()].map(g => { const builds = g.sort((a, b) => a.package.length - b.package.length), lead = builds[0], p = places[lead.id]; return { id: lead.id, name: lead.displayName, builds, laneId: lane(p?.laneId ?? null), parent: p?.parent ?? null, original: !!p?.original, saved: false, order: p?.order ?? null, hidden: builds.every(b => b.info?.hidden) }; });
  const ofVersion = new Map(tree.versions.map(v => [v.id, v.builds[0]?.botId]));
  for (const v of tree.versions) { const builds = v.builds.map(b => bots.find(x => x.id === b.botId)).filter((b): b is BotEntry => !!b).map(b => ({ ...b, debug: v.builds.find(x => x.botId === b.id)!.kind === 'debug' ? 'debug' as const : 'competition' as const })); if (v.draft || !builds.length || builds.every(b => seen.has(b.contentHash))) continue; cards.push({ id: builds[0].id, name: v.name, builds, laneId: lane(v.laneId), parent: v.parentId ? ofVersion.get(v.parentId) ?? null : null, original: v.parentState === 'original', saved: true, order: places[builds[0].id]?.order ?? null, hidden: false }); }
  const known = new Map(cards.map(c => [c.id, c])), depth = (c: VersionCard) => { let n = 0; for (let p = c.parent ? known.get(c.parent) : undefined; p && n < 500; p = p.parent ? known.get(p.parent) : undefined) n++; return n; };
  // below its parent if that one is in the same lane, otherwise by how far it is from the start
  const inLane = (l: Lane) => { const m = cards.filter(c => c.laneId === l.id && !c.original && !c.hidden).sort((a, b) => depth(a) - depth(b) || order(a, b)), out: VersionCard[] = [], add = (c: VersionCard) => { if (out.includes(c)) return; out.push(c); for (const k of m) if (k.parent === c.id) add(k); }; for (const c of m) if (!m.some(x => x.id === c.parent)) add(c); for (const c of m) add(c); return out.some(c => c.order !== null) ? out.map((c, i) => ({ c, k: c.order ?? i + 0.5 })).sort((a, b) => a.k - b.k).map(x => x.c) : out; };
  const rival = (c: VersionCard) => { const o = c.builds[0].info?.owner; return o ? o === 'reference' : !c.saved && c.builds[0].kind === 'classes'; };
  const free = cards.filter(c => !c.laneId && !c.original && !c.hidden).sort(order);
  return { tops: cards.filter(c => c.original && !c.hidden).sort(order), lanes: tree.lanes.map(l => ({ lane: l, cards: inLane(l) })), loose: free.filter(c => !rival(c)), rivals: free.filter(rival), hidden: cards.filter(c => c.hidden).sort(order), all: cards };
}
