import { replayFile, type M, type Rd, type T } from './bc26';
/** An invented game of 80 rounds in which one warning travels from rat 41 by squeak to king 8, through shared slot 4 to rat 93. Used to check that the app can follow it back. */
export const RELAY: M = { name: 'Relay', w: 14, h: 10, walls: [70, 71], dirt: [30], mines: [[3, 2]], kings: [{ id: 8, x: 6, y: 5, team: 1 }, { id: 9, x: 11, y: 8, team: 2 }], seed: 5 };
export const relayRounds = (n = 80, o: { late?: boolean } = {}): Rd[] => Array.from({ length: n }, (_, i): Rd => {
  const r = i + 1, t: T[] = [
    { id: 8, x: 6, y: 5, hp: 600, dir: 5, bc: 900, mc: 10, acts: r === 1 ? [{ spawn: { id: 41, x: 4, y: 3, team: 1, type: 1 } }, { spawn: { id: 93, x: 8, y: 3, team: 1, type: 1 } }] : [] },
    { id: 9, x: 11, y: 8, hp: 600, dir: 1, acts: r === 1 ? [{ spawn: { id: 55, x: 2, y: 7, team: 2, type: 1 } }] : [] },
    ...(r > 1 ? [
      { id: 41, x: 4, y: r < 60 ? 3 : 4, hp: 100, dir: r >= 65 ? 8 : 7, load: r > 20 ? 25 : 0, acts: [...(r === 21 ? [{ u: [7, 2 * 14 + 3] as [number, number] }] : []), ...(r === 70 ? [{ u: [17, 4 * 14 + 4] as [number, number] }] : []), ...(r === 30 ? [{ label: 'gather|next (4,4)|(7,7)' }] : [])] } satisfies T,
      { id: 93, x: r >= 75 && !o.late ? 7 : 8, y: 3, hp: 100, dir: 7 } satisfies T,
      { id: 55, x: 2, y: 7, hp: r >= 76 ? 90 : 100, dir: 3 } satisfies T] : [])];
  return { delivered: [r, 0], bank: [100, 100], kings: [1, 1], babies: [r > 1 ? 2 : 0, r > 1 ? 1 : 0], turns: t };
});
export const relayReplay = (o: { rounds?: number; late?: boolean } = {}) => replayFile({ a: 'relaybot', b: 'quietbot', map: RELAY, rounds: relayRounds(o.rounds, o), winner: 1 });
/** what `relaybot` would have printed. Its lines stand in the order of the turns: in a round king 8 plays before 41 and 93. */
export const relayLines = [
  '[A: #41@70] @bb1|0|sense|id=55|x=2|y=7|text=enemy rat', '[A: #41@70] @bb1|1|send|ch=squeak|raw=207|x=2|y=7|src=70.41.0|text=threat',
  '[A: #8@71] @bb1|0|read|ch=squeak|raw=207|id=41|src=70.41.1|x=2|y=7', '[A: #8@71] @bb1|1|write|ch=array|i=4|raw=711|src=71.8.0|until=90|x=2|y=7',
  '[A: #93@72] @bb1|0|read|ch=array|i=4|raw=711|x=2|y=7', '[A: #93@75] @bb1|0|target|x=2|y=7|src=72.93.0|text=defend', '[A: #93@75] @bb1|1|decide|text=go to the threat|rule=threat younger than 15 rounds|not=gather|bc=2100'];
