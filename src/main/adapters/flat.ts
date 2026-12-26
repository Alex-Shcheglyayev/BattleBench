/** A small read-only FlatBuffers cursor. Bounds are checked, because replays and maps are files from outside. */
export class Flat {
  constructor(readonly v: DataView, readonly pos: number) {}
  static root(b: Uint8Array): Flat { if (b.byteLength < 8) throw new Error('file is too short'); const v = new DataView(b.buffer, b.byteOffset, b.byteLength); return new Flat(v, v.getUint32(0, true)); }
  private at(field: number): number { const vt = this.pos - this.v.getInt32(this.pos, true), o = 4 + 2 * field; if (o >= this.v.getUint16(vt, true)) return 0; const x = this.v.getUint16(vt + o, true); return x ? this.pos + x : 0; }
  has(f: number) { return this.at(f) !== 0; }
  i32(f: number, d = 0) { const p = this.at(f); return p ? this.v.getInt32(p, true) : d; }
  i8(f: number, d = 0) { const p = this.at(f); return p ? this.v.getInt8(p) : d; }
  u8(f: number, d = 0) { const p = this.at(f); return p ? this.v.getUint8(p) : d; }
  struct(f: number): number { return this.at(f); }
  table(f: number): Flat | null { const p = this.at(f); return p ? new Flat(this.v, p + this.v.getUint32(p, true)) : null; }
  str(f: number): string | null { const p = this.at(f); if (!p) return null; const s = p + this.v.getUint32(p, true), n = this.v.getUint32(s, true); return new TextDecoder().decode(new Uint8Array(this.v.buffer, this.v.byteOffset + s + 4, n)); }
  /** start of the elements and their number */
  vec(f: number): { p: number; n: number } { const q = this.at(f); if (!q) return { p: 0, n: 0 }; const s = q + this.v.getUint32(q, true), n = this.v.getUint32(s, true); if (n > this.v.byteLength) throw new Error('damaged file: impossible list length'); return { p: s + 4, n }; }
  item(vec: { p: number }, i: number): Flat { const p = vec.p + 4 * i; return new Flat(this.v, p + this.v.getUint32(p, true)); }
  /** position of a struct inside a vector of unions */
  unionStruct(vec: { p: number }, i: number): number { const p = vec.p + 4 * i; return p + this.v.getUint32(p, true); }
  /** first text field of a table inside a vector of unions */
  itemStr(vec: { p: number }, i: number): string | null { return this.item(vec, i).str(0); }
  ints(f: number): number[] { const { p, n } = this.vec(f), o: number[] = []; for (let i = 0; i < n; i++) o.push(this.v.getInt32(p + 4 * i, true)); return o; }
}
