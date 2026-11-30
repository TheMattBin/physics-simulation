import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertClose } from '../../testing/approx.ts';
import {
  STRING_PRESETS,
  TWO_PI,
  arrivals,
  beatEnvelope,
  beatSignal,
  boomTime,
  endCorrection,
  fourierCoefficient,
  machAngle,
  modeAmplitudes,
  noteName,
  partialSum,
  pipeFrequency,
  pipeModeShape,
  powerFraction,
  presetB,
  renderBeatSound,
  renderDopplerSound,
  renderPipeSound,
  renderStringSound,
  resonanceTubeLengths,
  speedOfSound,
  stringModeFrequency,
  stringModes,
  stringShape,
  waveformValue,
  type DopplerParams,
  type StringParams,
} from './physics.ts';

const SR = 48000;

/** Dominant frequency of a signal by counting upward zero crossings (fine for one strong line). */
function zeroCrossingFrequency(buf: Float32Array, sampleRate: number, from = 0, to = buf.length): number {
  let first = -1;
  let last = -1;
  let count = 0;
  for (let i = from + 1; i < to; i++) {
    if (buf[i - 1] <= 0 && buf[i] > 0) {
      const t = i - 1 + buf[i - 1] / (buf[i - 1] - buf[i]);
      if (first < 0) first = t;
      else count++;
      last = t;
    }
  }
  return (count * sampleRate) / (last - first);
}

/** Amplitude of the component at frequency f (Goertzel-style projection over whole cycles). */
function amplitudeAt(buf: Float32Array, sampleRate: number, f: number): number {
  const n = Math.floor(Math.floor((buf.length * f) / sampleRate) * (sampleRate / f));
  let c = 0;
  let s = 0;
  for (let k = 0; k < n; k++) {
    c += buf[k] * Math.cos((TWO_PI * f * k) / sampleRate);
    s += buf[k] * Math.sin((TWO_PI * f * k) / sampleRate);
  }
  return (2 * Math.hypot(c, s)) / n;
}

const ideal = (over: Partial<StringParams> = {}): StringParams => ({
  L: 0.65,
  T: 70,
  mu: 4e-4,
  B: 0,
  excitation: 'pluck',
  at: 0.2,
  mode: 1,
  sigma1: 0,
  kappa: 0,
  ...over,
});

test('speed of sound in dry air: 331.3 m/s at 0 °C and 343.2 m/s at 20 °C', () => {
  assertClose(speedOfSound(0), 331.3, { abs: 0.1 }, 'c(0 °C)');
  assertClose(speedOfSound(20), 343.2, { abs: 0.1 }, 'c(20 °C)');
  assertClose(speedOfSound(-273.15 + 4 * 273.15) / speedOfSound(0), 2, { rel: 1e-12 }, 'c ∝ √T');
});

test('string presets tune to their notes, and plain steel adds the measured piano inharmonicity', () => {
  for (const p of STRING_PRESETS) {
    const f1 = stringModeFrequency({ L: p.L, T: p.T, mu: p.mu, B: presetB(p) }, 1);
    // within 10 cents of equal temperament
    assert.ok(Math.abs(1200 * Math.log2(f1 / p.target)) < 10, `${p.label}: ${f1.toFixed(2)} Hz vs ${p.target}`);
    assert.equal(noteName(f1).name, p.note);
  }
  const piano = STRING_PRESETS.find((p) => p.id === 'piano-c4')!;
  // Measured B near middle C is about 4e-4 (Young 1952; Fletcher & Rossing)
  const B = presetB(piano);
  assert.ok(B > 2e-4 && B < 8e-4, `B = ${B}`);
  const p = { L: piano.L, T: piano.T, mu: piano.mu, B };
  const f1 = stringModeFrequency(p, 1);
  assertClose(stringModeFrequency(p, 10) / (10 * f1), Math.sqrt((1 + 100 * B) / (1 + B)), { rel: 1e-12 }, 'stretched 10th partial');
  assert.ok(1200 * Math.log2(stringModeFrequency(p, 10) / (10 * f1)) > 30, 'the 10th partial is sharp by more than 30 cents');
});

test('Mersenne: f₁ = (1/2L)√(T/μ), so halving L doubles the pitch and 4× tension doubles it', () => {
  const p = ideal();
  const f = stringModeFrequency(p, 1);
  assertClose(f, Math.sqrt(p.T / p.mu) / (2 * p.L), { rel: 1e-15 }, 'f₁');
  assertClose(stringModeFrequency({ ...p, L: p.L / 2 }, 1), 2 * f, { rel: 1e-12 }, 'half length');
  assertClose(stringModeFrequency({ ...p, T: 4 * p.T }, 1), 2 * f, { rel: 1e-12 }, 'four times the tension');
  for (let n = 2; n <= 8; n++) assertClose(stringModeFrequency(p, n), n * f, { rel: 1e-12 }, `harmonic ${n}`);
});

test('a plucked string starts as a triangle, misses every harmonic with a node at the pluck point', () => {
  const p = ideal({ at: 0.25 });
  const h = 0.004;
  const m = stringModes(p, 400, h);
  const xs = Array.from({ length: 101 }, (_, j) => (j / 100) * p.L);
  const y = stringShape(p.L, m, 0, xs, new Float64Array(xs.length));
  for (let j = 0; j < xs.length; j++) {
    const u = xs[j] / p.L;
    const tri = u < 0.25 ? (h * u) / 0.25 : (h * (1 - u)) / 0.75;
    assertClose(y[j], tri, { abs: 2e-3 * h }, `y(${u.toFixed(2)}L, 0)`);
  }
  const amps = modeAmplitudes(m);
  for (const n of [4, 8, 12]) assert.ok(amps[n - 1] < 1e-12 * amps[0], `harmonic ${n} is absent when plucked at L/4`);
  assert.ok(amps[2] > 0.05 * amps[0], 'harmonic 3 is present');
});

test("d'Alembert: an ideal string is mirrored and inverted after half a period, restored after one", () => {
  const p = ideal({ at: 0.2 });
  const m = stringModes(p, 300, 0.003);
  const T1 = 1 / stringModeFrequency(p, 1);
  const xs = Array.from({ length: 41 }, (_, j) => (j / 40) * p.L);
  const y0 = stringShape(p.L, m, 0, xs, new Float64Array(41));
  const yHalf = stringShape(p.L, m, T1 / 2, xs, new Float64Array(41));
  const yOne = stringShape(p.L, m, T1, xs, new Float64Array(41));
  for (let j = 0; j < 41; j++) {
    assertClose(yHalf[j], -y0[40 - j], { abs: 1e-9 }, `y(x, T/2) = −y(L − x, 0) at j=${j}`);
    assertClose(yOne[j], y0[j], { abs: 1e-9 }, `y(x, T) = y(x, 0) at j=${j}`);
  }
});

test('a hammer strike sets the initial velocity, not the shape; damping makes higher modes die first', () => {
  const p = ideal({ excitation: 'strike', at: 0.12, sigma1: 1, kappa: 0.01 });
  const m = stringModes(p, 60, 0.002);
  assert.ok(m.a.every((v) => v === 0), 'starts flat');
  assert.ok(Math.max(...modeAmplitudes(m)) > 0);
  const t = 0.5;
  const ratio = (n: number) => Math.exp(-m.sigma[n - 1] * t);
  assert.ok(ratio(10) < ratio(1) * 0.7, 'the 10th mode loses more of its amplitude than the fundamental');
  // the hammer's position still removes the modes with a node there: at L/2, all even modes
  const mid = stringModes({ ...p, at: 0.5 }, 20, 0.002);
  for (const n of [2, 4, 6]) assert.ok(Math.abs(mid.b[n - 1]) < 1e-12 * Math.abs(mid.b[0]), `mode ${n} silent`);
});

test('the rendered string sound has the right pitch and a spectrum shaped by the pluck point', () => {
  const p = ideal({ at: 0.5, sigma1: 0.5, kappa: 0 });
  const m = stringModes(p, 40, 0.003);
  const buf = renderStringSound(p.L, m, SR, 1);
  const f1 = stringModeFrequency(p, 1);
  assertClose(amplitudeAt(buf, SR, 2 * f1) / amplitudeAt(buf, SR, f1), 0, { abs: 1e-3 }, 'no 2nd harmonic when plucked at the middle');
  // bridge force ∝ n·aₙ ∝ 1/n for odd n: the 3rd harmonic is a third of the fundamental
  assertClose(amplitudeAt(buf, SR, 3 * f1) / amplitudeAt(buf, SR, f1), 1 / 3, { rel: 0.02 }, '3rd / 1st');
  assert.ok(Math.max(...buf.map(Math.abs)) <= 0.9 + 1e-6, 'normalised');
});

test('pipes: open pipes have every harmonic, closed pipes only the odd ones, with end corrections', () => {
  const c = speedOfSound(20);
  const L = 0.6;
  const r = 0.01;
  const fo = pipeFrequency('open', 1, L, r, c);
  const fc = pipeFrequency('closed', 1, L, r, c);
  assertClose(fo, c / (2 * (L + 2 * 0.6133 * r)), { rel: 1e-15 }, 'open fundamental');
  assertClose(fc, c / (4 * (L + 0.6133 * r)), { rel: 1e-15 }, 'closed fundamental');
  assert.ok(Math.abs(fo / fc - 2) < 0.03, 'a closed pipe sounds an octave lower');
  for (let n = 1; n <= 5; n++) {
    assertClose(pipeFrequency('open', n, L, r, c), n * fo, { rel: 1e-12 }, `open resonance ${n}`);
    assertClose(pipeFrequency('closed', n, L, r, c), (2 * n - 1) * fc, { rel: 1e-12 }, `closed resonance ${n}`);
  }
  const tone = renderPipeSound('closed', 200, SR, 0.5);
  assertClose(amplitudeAt(tone, SR, 400) / amplitudeAt(tone, SR, 200), 0, { abs: 1e-3 }, 'closed pipe: no 2nd harmonic');
  assertClose(amplitudeAt(tone, SR, 600) / amplitudeAt(tone, SR, 200), 1 / 3, { rel: 0.01 }, 'closed pipe: 3rd harmonic');
});

test('pipe standing waves: pressure nodes Δ beyond open ends, displacement node at a closed end', () => {
  const L = 0.5;
  const r = 0.02;
  const d = endCorrection(r);
  for (let n = 1; n <= 4; n++) {
    assertClose(pipeModeShape('open', n, L, r, -d).p, 0, { abs: 1e-12 }, `open n=${n}: p at x = −Δ`);
    assertClose(pipeModeShape('open', n, L, r, L + d).p, 0, { abs: 1e-12 }, `open n=${n}: p at x = L + Δ`);
    assertClose(pipeModeShape('closed', n, L, r, 0).s, 0, { abs: 1e-15 }, `closed n=${n}: s at the closed end`);
    assertClose(Math.abs(pipeModeShape('closed', n, L, r, 0).p), 1, { abs: 1e-15 }, `closed n=${n}: pressure antinode`);
    assertClose(pipeModeShape('closed', n, L, r, L + d).p, 0, { abs: 1e-12 }, `closed n=${n}: p at x = L + Δ`);
  }
});

test('resonance tube: successive resonances are λ/2 apart, so c = 2f(L₂ − L₁)', () => {
  const c = speedOfSound(18);
  const f = 512;
  const [L1, L2, L3] = resonanceTubeLengths(f, c, 0.015, 3);
  assertClose(2 * f * (L2 - L1), c, { rel: 1e-12 }, 'c from two resonances');
  assertClose(L3 - L2, c / (2 * f), { rel: 1e-12 }, 'spacing λ/2');
  assertClose(pipeFrequency('closed', 1, L1, 0.015, c), f, { rel: 1e-12 }, 'first resonance');
  assertClose(pipeFrequency('closed', 2, L2, 0.015, c), f, { rel: 1e-12 }, 'second resonance');
});

test('Fourier series converge to square, sawtooth and triangle waves (Parseval)', () => {
  for (const w of ['square', 'sawtooth', 'triangle'] as const) {
    assertClose(powerFraction(w, 2000), 1, { abs: w === 'triangle' ? 1e-9 : 1e-3 }, `${w}: Σbₙ²/2 = ⟨f²⟩`);
    for (const theta of [0.3, 1.1, 2.0, 4.4, 5.9]) {
      assertClose(partialSum(w, 4000, theta), waveformValue(w, theta), { abs: w === 'triangle' ? 1e-6 : 2e-3 }, `${w}(${theta})`);
    }
  }
  assertClose(fourierCoefficient('square', 3), 4 / (3 * Math.PI), { rel: 1e-15 }, 'square b₃');
  assert.equal(fourierCoefficient('triangle', 2), 0);
  assertClose(fourierCoefficient('triangle', 3), -8 / (9 * Math.PI * Math.PI), { rel: 1e-15 }, 'triangle b₃');
  assertClose(powerFraction('square', 1), 8 / (Math.PI * Math.PI), { rel: 1e-12 }, 'the fundamental carries 81 % of a square wave');
});

test('Gibbs phenomenon: the square-wave partial sum overshoots by 8.95 % of the jump however many terms', () => {
  for (const N of [51, 201, 801]) {
    let peak = 0;
    for (let k = 1; k <= 4000; k++) peak = Math.max(peak, partialSum('square', N, (k / 4000) * (6 / N) * Math.PI));
    // overshoot (2/π)Si(π) − 1 = 0.17898 above the level 1, i.e. 8.95 % of the jump of 2
    assertClose(peak, 1.178979744, { abs: 2e-3 }, `peak with N = ${N}`);
  }
});

test('beats: two close tones swell and fade |f₁ − f₂| times a second', () => {
  const f1 = 440;
  const f2 = 443;
  for (const t of [0, 0.0123, 0.1, 0.25, 0.3333]) {
    const s = beatSignal(f1, f2, t);
    assertClose(s, 2 * Math.cos(Math.PI * (f1 - f2) * t) * Math.cos(Math.PI * (f1 + f2) * t), { abs: 1e-12 }, `identity at ${t}`);
    assert.ok(Math.abs(s) <= beatEnvelope(f1, f2, t) + 1e-12);
  }
  assertClose(beatEnvelope(f1, f2, 1 / (2 * 3)), 0, { abs: 1e-12 }, 'silent halfway through a beat');
  const buf = renderBeatSound(f1, f2, SR, 2);
  // loudness in 10 ms windows peaks every 1/3 s
  const win = 480;
  const loud: number[] = [];
  for (let k = 0; k + win <= buf.length; k += win) {
    let m = 0;
    for (let i = k; i < k + win; i++) m = Math.max(m, Math.abs(buf[i]));
    loud.push(m);
  }
  const peaks = loud.flatMap((v, i) => (i > 0 && i < loud.length - 1 && v >= loud[i - 1] && v > loud[i + 1] && v > 0.8 * 0.45 ? [i] : []));
  assertClose((peaks[peaks.length - 1] - peaks[0]) / (peaks.length - 1) / 100, 1 / 3, { rel: 0.03 }, 'beat period [s]');
});

const DOP = (mach: number): DopplerParams => ({ c: 343, v: 343 * mach, f0: 440, x0: -400 });

test('Doppler: f₀/(1 − M) approaching, f₀/(1 + M) receding, and the exact retarded time', () => {
  const p = DOP(0.3);
  // listener on the flight line ahead of the source, then behind it
  const ahead = arrivals(p, 0.5, 300, 0);
  assert.equal(ahead.length, 1);
  assertClose(ahead[0].f, 440 / (1 - 0.3), { rel: 1e-12 }, 'approaching');
  const behind = arrivals(p, 6, -300, 0);
  assertClose(behind[0].f, 440 / (1 + 0.3), { rel: 1e-12 }, 'receding');
  // off the line: the arrival really was emitted c(t − tₑ) away
  for (const t of [0.4, 1.3, 2.2, 3.9]) {
    const [a] = arrivals(p, t, 50, -80);
    const xs = p.x0 + p.v * a.te;
    assertClose(Math.hypot(50 - xs, -80), p.c * (t - a.te), { rel: 1e-12 }, `|r| = c(t − tₑ) at t=${t}`);
  }
  // the rendered fly-by starts high and ends low
  const buf = renderDopplerSound(p, 0, -30, 0.2, 7.8, SR);
  const early = zeroCrossingFrequency(buf, SR, 0, SR);
  const late = zeroCrossingFrequency(buf, SR, buf.length - SR, buf.length);
  assertClose(early / late, (1 + 0.3 * 0.99) / (1 - 0.3 * 0.99), { rel: 0.03 }, 'pitch drop of a passing source');
});

test('supersonic: silence until the Mach cone (sin μ = 1/M) arrives, then two sounds at once', () => {
  const p = DOP(2);
  assertClose(machAngle(2)!, Math.PI / 6, { rel: 1e-12 }, 'Mach 2 cone half-angle 30°');
  assert.equal(machAngle(0.9), null);
  assertClose(machAngle(1)!, Math.PI / 2, { rel: 1e-15 }, 'at Mach 1 the cone is a plane');
  // at exactly Mach 1 the sound arrives with the source, when it passes the listener's x
  const sonic = DOP(1);
  const t1 = boomTime(sonic, 0, -100)!;
  assertClose(t1, (0 - sonic.x0) / sonic.v, { rel: 1e-12 }, 'Mach 1 arrival time');
  assert.equal(arrivals(sonic, t1 - 0.01, 0, -100).length, 0, 'nothing before');
  assert.equal(arrivals(sonic, t1 + 0.01, 0, -100).length, 1, 'one arrival after');
  const xo = 0;
  const yo = -100;
  const tb = boomTime(p, xo, yo)!;
  assertClose(p.x0 + p.v * tb - xo, 100 * Math.sqrt(3), { rel: 1e-12 }, 'source is d√(M² − 1) past the listener');
  assert.equal(arrivals(p, tb - 0.01, xo, yo).length, 0, 'silent before the boom');
  const after = arrivals(p, tb + 0.05, xo, yo);
  assert.equal(after.length, 2, 'two arrivals after the boom');
  assert.ok(after.some((a) => a.f < 0), 'one of them arrives time-reversed (emitted while approaching faster than sound)');
  // the cone is where both arrivals merge: the line to the listener makes cos θ = 1/M
  const near = arrivals(p, tb + 1e-7, xo, yo);
  for (const a of near) assertClose(a.cosTheta, 0.5, { abs: 2e-3 }, 'cos θ at the cone');
});
