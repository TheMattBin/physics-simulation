import type { Part, PartKind } from './physics.ts';

/** Breadboard of COLS × ROWS nodes; parts sit on the edges between neighbouring nodes. */
export const COLS = 9;
export const ROWS = 6;
export const N_NODES = COLS * ROWS;

export const node = (x: number, y: number) => y * COLS + x;
export const nodeX = (n: number) => n % COLS;
export const nodeY = (n: number) => Math.floor(n / COLS);

/** Order-independent key of the edge between two neighbouring nodes. */
export const edgeKey = (a: number, b: number) => (a < b ? a * N_NODES + b : b * N_NODES + a);

export interface Preset {
  id: string;
  label: string;
  note: string;
  parts: Part[];
  /** Initial capacitor voltages by part id (V) */
  charge?: Record<number, number>;
}

type Pt = [number, number];

class Builder {
  parts: Part[] = [];
  charge: Record<number, number> = {};
  private add(kind: PartKind, from: Pt, to: Pt, extra: Partial<Part> = {}): number {
    const id = this.parts.length + 1;
    this.parts.push({ id, kind, a: node(...from), b: node(...to), value: 0, ...extra });
    return id;
  }
  /** Wires along straight runs through the given corner points */
  wire(...pts: Pt[]): this {
    for (let i = 1; i < pts.length; i++) {
      let [x, y] = pts[i - 1];
      const [x1, y1] = pts[i];
      while (x !== x1 || y !== y1) {
        const nx = x + Math.sign(x1 - x);
        const ny = nx === x ? y + Math.sign(y1 - y) : y;
        this.add('wire', [x, y], [nx, ny]);
        x = nx;
        y = ny;
      }
    }
    return this;
  }
  resistor(a: Pt, b: Pt, R: number): this {
    this.add('resistor', a, b, { value: R });
    return this;
  }
  bulb(a: Pt, b: Pt, R = 12): this {
    this.add('bulb', a, b, { value: R });
    return this;
  }
  /** Battery from its negative terminal `minus` to its positive terminal `plus` */
  battery(minus: Pt, plus: Pt, emf: number, r = 0): this {
    this.add('battery', minus, plus, { value: emf, r });
    return this;
  }
  /** Capacitor with v = V(a) − V(b) */
  capacitor(a: Pt, b: Pt, C: number, v0 = 0): this {
    const id = this.add('capacitor', a, b, { value: C });
    if (v0) this.charge[id] = v0;
    return this;
  }
  switch(a: Pt, b: Pt, closed: boolean): this {
    this.add('switch', a, b, { closed });
    return this;
  }
  /** Meter with its red (+) lead at a */
  ammeter(a: Pt, b: Pt): this {
    this.add('ammeter', a, b);
    return this;
  }
  voltmeter(a: Pt, b: Pt): this {
    this.add('voltmeter', a, b);
    return this;
  }
  done(id: string, label: string, note: string): Preset {
    return { id, label, note, parts: this.parts, charge: Object.keys(this.charge).length ? this.charge : undefined };
  }
}

export const PRESETS: Preset[] = [
  new Builder()
    // Left: two 12 Ω bulbs in series on 6 V
    .battery([0, 3], [0, 2], 6)
    .wire([0, 2], [0, 1], [1, 1])
    .bulb([1, 1], [2, 1])
    .bulb([2, 1], [3, 1])
    .wire([3, 1], [3, 4], [0, 4], [0, 3])
    // Right: the same two bulbs in parallel on 6 V
    .battery([5, 3], [5, 2], 6)
    .wire([5, 2], [5, 1], [8, 1])
    .wire([7, 1], [7, 2])
    .bulb([7, 2], [7, 3])
    .wire([7, 3], [7, 4])
    .wire([8, 1], [8, 2])
    .bulb([8, 2], [8, 3])
    .wire([8, 3], [8, 4])
    .wire([5, 3], [5, 4], [8, 4])
    .done('bulbs', 'Series vs Parallel Bulbs', 'Same bulbs, same battery: in series each gets half the voltage and a quarter of the power.'),
  new Builder()
    .resistor([1, 1], [1, 2], 4)
    .battery([1, 3], [1, 2], 12)
    .ammeter([1, 4], [1, 3])
    .wire([4, 1], [4, 2])
    .resistor([4, 2], [4, 3], 6)
    .ammeter([4, 3], [4, 4])
    .resistor([7, 1], [7, 2], 3)
    .battery([7, 3], [7, 2], 6)
    .ammeter([7, 4], [7, 3])
    .wire([1, 1], [7, 1])
    .wire([1, 4], [7, 4])
    .done('kirchhoff', "Kirchhoff: Two Batteries", 'Three branches meet at two junctions. The 6 V battery is pushed backwards: it is being charged.'),
  new Builder()
    .battery([1, 3], [1, 2], 9)
    .wire([1, 2], [1, 1], [6, 1])
    .wire([1, 3], [1, 4], [6, 4])
    .resistor([3, 1], [3, 2], 100)
    .wire([3, 2], [3, 3])
    .resistor([3, 3], [3, 4], 200)
    .resistor([6, 1], [6, 2], 150)
    .wire([6, 2], [6, 3])
    .resistor([6, 3], [6, 4], 300)
    .wire([3, 2], [4, 2])
    .ammeter([4, 2], [5, 2])
    .wire([5, 2], [6, 2])
    .done('bridge', 'Wheatstone Bridge', 'Balanced when R₁/R₂ = R₃/Rₓ: the meter across the middle reads zero. Change Rₓ to unbalance it.'),
  new Builder()
    .battery([1, 3], [1, 2], 12)
    .wire([1, 2], [1, 1], [4, 1])
    .wire([1, 3], [1, 4], [7, 4])
    .resistor([4, 1], [4, 2], 10_000)
    .wire([4, 2], [4, 3])
    .resistor([4, 3], [4, 4], 10_000)
    .wire([4, 2], [5, 2], [5, 3])
    .voltmeter([5, 3], [5, 4])
    .wire([5, 2], [6, 2])
    .switch([6, 2], [7, 2], false)
    .wire([7, 2], [7, 3])
    .resistor([7, 3], [7, 4], 10_000)
    .done('divider', 'Divider Under Load', 'Two equal resistors halve 12 V. Close the switch to add a load and watch the output sag.'),
  new Builder()
    .battery([1, 3], [1, 2], 9)
    .wire([1, 2], [1, 1])
    .switch([1, 1], [2, 1], true)
    .resistor([2, 1], [3, 1], 10_000)
    .ammeter([3, 1], [4, 1])
    .wire([4, 1], [4, 2])
    .capacitor([4, 2], [4, 3], 470e-6)
    .wire([4, 3], [4, 4])
    .wire([1, 3], [1, 4], [6, 4])
    .wire([4, 2], [3, 2])
    .voltmeter([3, 2], [3, 3])
    .wire([3, 3], [4, 3])
    .wire([4, 1], [5, 1])
    .switch([5, 1], [6, 1], false)
    .wire([6, 1], [6, 2])
    .resistor([6, 2], [6, 3], 4_700)
    .wire([6, 3], [6, 4])
    .done('rc', 'RC Charge & Discharge', 'τ = RC: 10 kΩ × 470 µF = 4.7 s to charge. Open the left switch and close the right one to discharge.'),
  new Builder()
    .capacitor([1, 2], [1, 3], 1000e-6, 9)
    .wire([1, 2], [1, 1], [2, 1])
    .switch([2, 1], [3, 1], false)
    .resistor([3, 1], [4, 1], 1_000)
    .wire([4, 1], [5, 1], [5, 2])
    .capacitor([5, 2], [5, 3], 1000e-6)
    .wire([5, 3], [5, 4], [1, 4], [1, 3])
    .done('twocap', 'Two-Capacitor Puzzle', 'A charged capacitor shares its charge with an empty one. Where does half the energy go?'),
];
