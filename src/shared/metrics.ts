/** What the numbers in the pair view mean. `inferred` ones are computed from positions and actions, not stated by the engine. */
export const METRICS: { id: string; label: string; unit?: string; inferred: boolean; how: string }[] = [
  { id: 'delivered', label: 'Cheese delivered', inferred: false, how: 'Total handed to rat kings so far, as the engine reports it. It is not the bank balance.' },
  { id: 'bank', label: 'Cheese in the bank', inferred: false, how: 'Balance at that round. The engine packs it into the rat king field as kings + 10 x balance; this is the unpacked value (engine 1.2.x).' },
  { id: 'babies', label: 'Baby rats alive', inferred: false, how: 'As the engine reports it.' },
  { id: 'kings', label: 'Rat kings alive', inferred: false, how: 'Unpacked from the same field as the bank.' },
  { id: 'kingHealth', label: 'Rat king health', inferred: true, how: 'Sum of the health of living rat kings after their last turn.' },
  { id: 'deaths', label: 'Rats lost', inferred: true, how: 'Units removed so far, counted from death records. Rats that merge into a rat king are removed too and are included.' },
  { id: 'stationary', label: 'Turns without moving', unit: '%', inferred: true, how: 'Baby rat turns that ended on the same tile as the turn before, divided by all baby rat turns so far. A guard on its post is counted too, so high does not mean stuck.' },
  { id: 'nearSpawn', label: 'Baby rats near the start', inferred: true, how: "Living baby rats at most 5 tiles (king's move) from where the team's first rat king started." },
];
