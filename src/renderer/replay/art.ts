import { call } from '../store';

/** The client's pictures, scaled once to a size that is good for drawing. Null while there are none: then simple shapes are drawn. */
export type Sprites = Map<string, ImageBitmap>;
let sprites: Sprites | null = null, loading: Promise<Sprites | null> | null = null; const waiting = new Set<() => void>();
export const spritesNow = () => sprites;
export const onSprites = (f: () => void) => { waiting.add(f); return () => { waiting.delete(f); }; };
export function loadSprites(): Promise<Sprites | null> {
  return loading ??= (async () => {
    const a = await call('clientArt'); if (!a) { loading = null; return null; } const o: Sprites = new Map();
    await Promise.all(Object.entries(a).map(async ([k, b]) => { const w = k.includes('rat_king') ? 480 : k.includes('/cat/') ? 320 : 160; try { o.set(k.replace(/^robots\/|^icons\/|\.png$|_64x64\.png$/g, ''), await createImageBitmap(new Blob([b as Uint8Array<ArrayBuffer>], { type: 'image/png' }), k.includes('squeak') ? {} : { resizeWidth: w, resizeHeight: w, resizeQuality: 'high' })); } catch { /* that one stays a shape */ } }));
    sprites = o.size ? o : null; for (const f of waiting) f(); return sprites;
  })().catch(() => { loading = null; return null; });
}
