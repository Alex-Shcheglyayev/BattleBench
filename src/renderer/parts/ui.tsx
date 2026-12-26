import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, ChevronDown, CircleX, Info, Search, X } from 'lucide-react';
import type { BotEntry, DebugStatus, Issue, Outcome } from '../../shared/types';

/** Small building blocks. Nothing here knows about matches except the bot picker at the end. */
export const cx = (...x: (string | false | null | undefined)[]) => x.filter(Boolean).join(' ');

// ---- tooltips: any element with data-tip, by mouse and by keyboard focus
export function Tips() {
  const [t, set] = useState<{ text: string; x: number; y: number; below: boolean } | null>(null), box = useRef<HTMLDivElement>(null), at = useRef<Element | null>(null);
  useEffect(() => {
    let timer = 0, held = false; const off = () => { clearTimeout(timer); at.current = null; held = false; set(null); };
    const place = (el: Element) => { if (!el.isConnected) return; const r = el.getBoundingClientRect(), below = r.top < 90; set({ text: el.getAttribute('data-tip')!, x: r.left + r.width / 2, y: below ? r.bottom + 6 : r.top - 6, below }); };
    const show = (e: Event, wait: number) => { const el = (e.target as Element).closest?.('[data-tip]'); if (el === at.current || held && !el) return; clearTimeout(timer); held = false; at.current = el ?? null; if (!el) { set(null); return; } timer = window.setTimeout(() => place(el), wait); };
    const over = (e: Event) => show(e, (e.target as Element).closest?.('.help') ? 60 : 350), focus = (e: Event) => { if ((e.target as Element).matches?.(':focus-visible')) show(e, 0); };
    // a click on a question mark keeps its text open until the next click somewhere else; a click on anything else hides the text
    const down = (e: Event) => { const h = (e.target as Element).closest?.('.help'); if (!h) { off(); return; } const again = held && at.current === h; clearTimeout(timer); if (again) { off(); return; } held = true; at.current = h; place(h); }, blur = () => { if (!held) off(); };
    // a list that scrolls elsewhere (live runs do that on their own) must not take the text away
    const scroll = (e: Event) => { if (at.current && (e.target as Node).contains?.(at.current)) off(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') off(); }; document.addEventListener('mouseover', over); document.addEventListener('focusin', focus); document.addEventListener('focusout', blur); document.addEventListener('mousedown', down); document.addEventListener('scroll', scroll, true); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mouseover', over); document.removeEventListener('focusin', focus); document.removeEventListener('focusout', blur); document.removeEventListener('mousedown', down); document.removeEventListener('scroll', scroll, true); document.removeEventListener('keydown', key); };
  }, []);
  useLayoutEffect(() => { const b = box.current; if (!b || !t) return; const w = b.offsetWidth; b.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, t.x - w / 2))}px`; b.style.top = `${t.below ? t.y : t.y - b.offsetHeight}px`; }, [t]);
  if (!t) return null; const dlg = [...document.querySelectorAll('dialog[open]')].pop(); return createPortal(<div ref={box} className="tipbox" role="tooltip">{t.text}</div>, dlg ?? document.body);
}
export const Help = ({ children }: { children: string }) => <button type="button" className="help" data-tip={children} aria-label={children}>?</button>;

export function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { v: T; t: ReactNode; tip?: string; help?: string; off?: boolean }[]; label: string }) {
  const n = useId(); return <div className="seg" role="radiogroup" aria-label={label}>{options.map(o => <label key={o.v} data-tip={o.tip}><input type="radio" name={n} aria-label={o.help && typeof o.t === 'string' ? o.t : undefined} checked={o.v === value} disabled={o.off} onChange={() => onChange(o.v)} />{o.t}{o.help && <Help>{o.help}</Help>}</label>)}</div>;
}
export const Check = ({ on, set, children, tip, off }: { on: boolean; set: (v: boolean) => void; children: ReactNode; tip?: string; off?: boolean }) => <label className="row" data-tip={tip} style={{ cursor: 'pointer' }}><input type="checkbox" checked={on} disabled={off} onChange={e => set(e.target.checked)} />{children}</label>;
export function SearchBox({ value, set, label, auto, width }: { value: string; set: (s: string) => void; label: string; auto?: boolean; width?: number }) { return <div className="search" style={{ width: width ?? '100%' }}><Search size={14} /><input className="in" value={value} autoFocus={auto} placeholder={label} aria-label={label} onChange={e => set(e.target.value)} onKeyDown={e => { if (e.key === 'Escape' && value) { e.stopPropagation(); e.preventDefault(); set(''); } }} /></div>; }
export function NumberIn({ value, set, min, max, step = 1, label, width = 74, off }: { value: number; set: (n: number) => void; min: number; max: number; step?: number; label: string; width?: number; off?: boolean }) {
  const [t, st] = useState(String(value)); useEffect(() => st(String(value)), [value]); const done = () => { const n = Number(t); if (t.trim() && isFinite(n)) { const c = Math.min(max, Math.max(min, step === 1 ? Math.round(n) : n)); set(c); st(String(c)); } else st(String(value)); };
  return <input className="in num" type="number" aria-label={label} disabled={off} style={{ width }} min={min} max={max} step={step} value={t} onChange={e => { st(e.target.value); const n = Number(e.target.value); if (e.target.value && n >= min && n <= max && (step !== 1 || Number.isInteger(n))) set(n); }} onBlur={done} onKeyDown={e => { if (e.key === 'Enter') done(); }} />;
}
export function TextIn({ value, commit, label, area, max = 2000, width, placeholder }: { value: string; commit: (s: string) => void; label: string; area?: boolean; max?: number; width?: number | string; placeholder?: string }) {
  const [t, set] = useState(value), last = useRef({ t, value, commit }); useEffect(() => set(value), [value]); last.current = { t, value, commit }; useEffect(() => () => { const l = last.current; if (l.t !== l.value) l.commit(l.t); }, []);
  const p = { value: t, maxLength: max, 'aria-label': label, placeholder, onBlur: () => { if (t !== value) commit(t); } }; return area ? <textarea rows={4} {...p} onChange={e => set(e.target.value)} /> : <input className="in" style={{ width }} {...p} onChange={e => set(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && t !== value) commit(t); }} />;
}

export function Dialog({ title, onClose, children, footer, className, width, extra }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; className?: string; width?: number; extra?: ReactNode }) {
  const r = useRef<HTMLDialogElement>(null), id = useId(); useEffect(() => { const d = r.current!, back = document.activeElement as HTMLElement | null; d.showModal(); return () => { d.close(); back?.focus?.(); }; }, []);
  return createPortal(<dialog ref={r} className={className} style={{ width }} aria-labelledby={id} onCancel={e => { if (e.target === r.current) { e.preventDefault(); onClose(); } }} onMouseDown={e => { if (e.target === r.current) { const b = r.current!.getBoundingClientRect(); if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) onClose(); } }}><header><h2 id={id}>{title}</h2>{extra}<button className="btn plain right" onClick={onClose} aria-label="Close"><X size={16} /></button></header><div className="body">{children}</div>{footer && <footer>{footer}</footer>}</dialog>, document.body);
}
export interface Ask { title: string; text: ReactNode; ok: string; danger?: boolean; run: () => void | Promise<void> }
export const Confirm = ({ ask, close }: { ask: Ask; close: () => void }) => <Dialog title={ask.title} onClose={close} width={460} footer={<><button className="btn right" onClick={close}>Cancel</button><button className={cx('btn', ask.danger ? 'warn' : 'go')} autoFocus onClick={() => { close(); void ask.run(); }}>{ask.ok}</button></>}>{ask.text}</Dialog>;

export function Note({ level, children, action }: { level: Issue['level'] | 'ok'; children: ReactNode; action?: ReactNode }) { const I = level === 'error' ? CircleX : level === 'warning' ? AlertTriangle : level === 'ok' ? CheckCircle2 : Info; return <div className={`note ${level}`} role={level === 'error' ? 'alert' : undefined}><I size={15} aria-label={level} /><div className="grow">{children}{action && <div style={{ marginTop: 6 }}>{action}</div>}</div></div>; }

/** panel under a button; flips up near the bottom of the window */
export function Popover({ anchor, onClose, children, width = 360, height = 400 }: { anchor: HTMLElement; onClose: () => void; children: ReactNode; width?: number; height?: number }) {
  const r = useRef<HTMLDivElement>(null), b = anchor.getBoundingClientRect(), up = innerHeight - b.bottom < Math.min(height, 280) && b.top > innerHeight - b.bottom, h = Math.min(height, (up ? b.top : innerHeight - b.bottom) - 14), w = Math.min(Math.max(width, b.width), innerWidth - 16);
  useEffect(() => { const out = (e: MouseEvent) => { if (!r.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose(); }, key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); anchor.focus(); } }; document.addEventListener('mousedown', out); document.addEventListener('keydown', key, true); window.addEventListener('resize', onClose); return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', onClose); }; }, [anchor, onClose]);
  return createPortal(<div ref={r} className="pop" onBlur={e => { if (e.relatedTarget && !r.current?.contains(e.relatedTarget as Node) && !anchor.contains(e.relatedTarget as Node) && !(e.relatedTarget as Node).contains(r.current)) onClose(); }} style={{ width: w, maxHeight: h, left: Math.max(8, Math.min(b.left, innerWidth - w - 8)), ...(up ? { bottom: innerHeight - b.top + 4 } : { top: b.bottom + 4 }) }}>{children}</div>, anchor.closest('dialog') ?? document.body);
}

// ---- sortable table
export interface Column<T> { id: string; head: string; tip?: string; num?: boolean; width?: number; sort?: (r: T) => string | number | null; cell: (r: T) => ReactNode }
export function Table<T>({ rows, cols, id, onRow, first, empty, limit = 300, selected, label }: { rows: T[]; cols: Column<T>[]; id: (r: T) => string; onRow?: (r: T) => void; first?: [string, 1 | -1]; empty?: ReactNode; limit?: number; selected?: string | null; label: string }) {
  const [s, set] = useState<[string, 1 | -1] | null>(first ?? null), [n, more] = useState(limit), c = s && cols.find(x => x.id === s[0]);
  const sorted = useMemo(() => !c?.sort ? rows : [...rows].sort((a, b) => { const x = c.sort!(a), y = c.sort!(b); if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1; return (typeof x === 'string' ? x.localeCompare(String(y), undefined, { numeric: true }) : x - Number(y)) * s![1]; }), [rows, c, s]);
  if (!rows.length && empty) return <>{empty}</>;
  return <><table aria-label={label}><thead><tr>{cols.map(h => <th key={h.id} className={h.num ? 'num' : undefined} style={{ width: h.width }} aria-sort={s?.[0] === h.id ? s[1] > 0 ? 'ascending' : 'descending' : undefined}>{h.sort ? <button data-tip={h.tip} onClick={() => set(s?.[0] === h.id ? [h.id, -s[1] as 1 | -1] : [h.id, h.num ? -1 : 1])}>{h.head}{s?.[0] === h.id && (s[1] > 0 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}</button> : <span data-tip={h.tip}>{h.head}</span>}</th>)}</tr></thead>
    <tbody>{sorted.slice(0, n).map(r => <tr key={id(r)} className={cx(onRow && 'act', selected === id(r) && 'sel')} tabIndex={onRow ? 0 : undefined} onClick={onRow && (e => { if (!(e.target as Element).closest('button,input,a,select')) onRow(r); })} onKeyDown={onRow && (e => { if (e.key === 'Enter' && e.target === e.currentTarget) onRow(r); })}>{cols.map(h => <td key={h.id} className={h.num ? 'num' : undefined}>{h.cell(r)}</td>)}</tr>)}</tbody></table>
    {sorted.length > n && <button className="btn" style={{ marginTop: 8 }} onClick={() => more(n + 500)}>Show more ({(sorted.length - n).toLocaleString('en-US')} left)</button>}</>;
}

// ---- words and marks that go with a result
export const Debug = ({ d, why }: { d: DebugStatus; why?: string }) => <span className={cx('tag', d === 'debug' && 'debug')} data-tip={why}>{d === 'unknown' ? 'unlabelled' : d}</span>;
export const Version = ({ v }: { v: 'baseline' | 'candidate' | null }) => v ? <span className={cx('tag', v === 'baseline' ? 'base' : 'cand')}>{v === 'baseline' ? 'Baseline' : 'Candidate'}</span> : null;
export const SideMark = ({ s }: { s: 'A' | 'B' }) => <span className={cx('sd', s === 'B' && 'b')} data-tip={`Team ${s} is the engine's starting side`}>{s}</span>;
export const outcomeText = (o: Outcome | null) => o === 'win' ? 'Win' : o === 'loss' ? 'Loss' : o === 'draw' ? 'Draw' : 'No result';
export const Hash = ({ h }: { h: string }) => <code className="faint" data-tip={`Content hash ${h}`}>{h.slice(0, 7)}</code>;

// ---- bots
/** by name, with numbers in their own order and a place nobody knows (#?) after the known ones */
/** a sort key that puts numbers in their own order: #2 before #10 before #? */
export const rank = (s: string) => s.toLowerCase().replace('#?', '#9999').replace(/\d+/g, n => n.padStart(6, '0'));
export const byName = (a: BotEntry, b: BotEntry) => { const k = (x: BotEntry) => x.displayName.replace('#?', '#9999'); return k(a).localeCompare(k(b), undefined, { numeric: true, sensitivity: 'base' }); };
export function BotPicker({ bots: every, value, onChange, multi, label, exclude, recent, groups }: { bots: BotEntry[]; value: string[]; onChange: (ids: string[]) => void; multi?: boolean; label: string; exclude?: string[]; recent: string[]; groups?: ReactNode }) {
  const [open, setOpen] = useState(false), [q, setQ] = useState(''), [at, setAt] = useState(0), ref = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), lid = useId(), by = useMemo(() => new Map(every.map(b => [b.id, b])), [every]), close = useCallback(() => setOpen(false), []);
  const items = useMemo(() => { const bots = every.filter(b => !b.info?.hidden || value.includes(b.id)), w = q.toLowerCase().split(/\s+/).filter(Boolean), hit = [...bots.filter(b => b.kind === 'source').sort(byName), ...bots.filter(b => b.kind === 'classes').sort(byName), ...bots.filter(b => b.kind !== 'source' && b.kind !== 'classes')].filter(b => w.every(x => `${b.displayName} ${b.package} ${b.root}`.toLowerCase().includes(x))), rec = q ? [] : recent.map(i => by.get(i)).filter((b): b is BotEntry => !!b && !b.info?.hidden).slice(0, 4); return [...rec.map(b => ({ b, h: 'Recent' })), ...hit.filter(b => !rec.includes(b)).map(b => ({ b, h: b.kind === 'saved' ? 'Saved versions' : b.kind === 'imported' ? 'Imported' : b.kind === 'classes' ? 'Opponents and other compiled bots' : 'Source folders' }))]; }, [every, value, q, recent, by]);
  const pick = (b: BotEntry) => { if (b.problems.length || exclude?.includes(b.id)) return; if (multi) onChange(value.includes(b.id) ? value.filter(x => x !== b.id) : [...value, b.id]); else { onChange([b.id]); setOpen(false); ref.current?.focus(); } };
  const move = (d: number) => { const n = Math.max(0, Math.min(items.length - 1, at + d)); setAt(n); list.current?.querySelector(`[data-i="${n}"]`)?.scrollIntoView({ block: 'nearest' }); };
  return <>
    <div ref={ref} className="pick" role="combobox" tabIndex={0} aria-label={label} aria-expanded={open} aria-controls={lid} aria-haspopup="listbox" onClick={e => { if (!(e.target as Element).closest('.chip button')) { setOpen(!open); setQ(''); setAt(0); } }} onKeyDown={e => { if (e.target === e.currentTarget && ['Enter', ' ', 'ArrowDown'].includes(e.key)) { e.preventDefault(); setOpen(true); setQ(''); setAt(0); } }}>
      <div className="chips">{value.length ? value.map(i => { const b = by.get(i); return <span key={i} className="chip" data-tip={b ? `${b.package} in ${b.root}` : undefined}><span className="cut" style={{ paddingLeft: 3 }}>{b?.displayName ?? 'missing bot'}</span>{b?.debug === 'debug' && <span className="amber small">debug</span>}<button aria-label={`Remove ${b?.displayName ?? 'missing bot'}`} onClick={() => onChange(value.filter(x => x !== i))}><X size={12} /></button></span>; }) : <span className="faint" style={{ padding: '2px 3px' }}>{multi ? 'Choose one or more' : 'Choose a bot'}</span>}</div><ChevronDown size={15} className="mute" style={{ flex: 'none' }} />
    </div>
    {open && ref.current && <Popover anchor={ref.current} onClose={close} width={440}>
      <input className="in" autoFocus placeholder="Search by name, package or folder" aria-label={`Search ${label}`} value={q} role="searchbox" aria-controls={lid} aria-activedescendant={items[at] ? `${lid}-${at}` : undefined} onChange={e => { setQ(e.target.value); setAt(0); }} onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); move(1); } else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); } else if (e.key === 'Enter' && items[at]) { e.preventDefault(); pick(items[at].b); } }} />
      {groups && <div className="row wrap gap4" style={{ padding: '0 8px 6px' }}>{groups}</div>}
      <div className="opts" id={lid} role="listbox" aria-multiselectable={multi} ref={list}>{items.length ? items.map(({ b, h }, i) => <div key={b.id}>{h !== items[i - 1]?.h && <div className="hd">{h}</div>}<div id={`${lid}-${i}`} data-i={i} role="option" aria-selected={value.includes(b.id)} aria-disabled={!!b.problems.length || exclude?.includes(b.id)} className={cx('opt', i === at && 'at')} onMouseMove={() => { if (at !== i) setAt(i); }} onClick={() => pick(b)}>
        <input type={multi ? 'checkbox' : 'radio'} readOnly tabIndex={-1} checked={value.includes(b.id)} style={{ pointerEvents: 'none' }} /><span className="cut strong">{b.displayName}</span><Debug d={b.debug} /><span className="sub row small mute"><span className="cut">{b.package} in {b.root}</span><span className="right"><Hash h={b.contentHash} /></span></span>{b.problems[0] && <span className="sub small bad">{b.problems[0]}</span>}{exclude?.includes(b.id) && <span className="sub small amber">Already chosen on the other side</span>}</div></div>) : <p className="mute" style={{ padding: 10 }}>No bot matches this search.</p>}</div>
    </Popover>}
  </>;
}
