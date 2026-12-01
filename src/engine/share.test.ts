import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bool, formatNumber, json, num, oneOf, orNone, pair, readField, refine, setupQuery, shareUrl } from './share.ts';

test('numbers are written short and read back within the slider range', () => {
  const field = num(0.5, 4);
  assert.equal(field.format(1.5), '1.5');
  assert.equal(formatNumber(0.1 + 0.2), '0.3');
  assert.equal(formatNumber(-0), '0');
  assert.equal(field.parse('2.25'), 2.25);
  // A hand-edited or out-of-date link can't take a solver past its slider's bounds
  assert.equal(field.parse('99'), 4);
  assert.equal(field.parse('-1e9'), 0.5);
  for (const bad of ['', ' ', 'abc', 'NaN', 'Infinity', '1e999']) assert.equal(field.parse(bad), undefined, bad);
});

test('integer fields round', () => {
  assert.equal(num(1, 8, { int: true }).parse('3.6'), 4);
  assert.equal(num(1, 8, { int: true }).parse('0'), 1);
});

test('switches and choices accept only their own values', () => {
  assert.equal(bool.parse('1'), true);
  assert.equal(bool.parse('0'), false);
  assert.equal(bool.parse('yes'), undefined);
  assert.equal(bool.format(true), '1');
  const scenario = oneOf(['string', 'pipe', 'doppler'] as const);
  assert.equal(scenario.parse('pipe'), 'pipe');
  assert.equal(scenario.parse('PIPE'), undefined);
  assert.equal(scenario.parse('constructor'), undefined);
});

test('a position is written as two clamped coordinates', () => {
  const event = pair('x', 'ct', -9.2, 9.2);
  assert.equal(event.format({ x: -2, ct: 1.5 }), '-2,1.5');
  assert.deepEqual(event.parse('-2,1.5'), { x: -2, ct: 1.5 });
  assert.deepEqual(event.parse('20,0'), { x: 9.2, ct: 0 });
  for (const bad of ['1', '1,2,3', '1,', 'a,b']) assert.equal(event.parse(bad), undefined, bad);
});

test("a refined field applies the lab's rule after parsing", () => {
  const charge = refine(num(-3.5, 3.5), (v) => (Math.abs(v) < 0.2 ? 0.5 : v));
  assert.equal(charge.parse('0'), 0.5);
  assert.equal(charge.parse('-2'), -2);
  assert.equal(charge.parse('-9'), -3.5);
  assert.equal(charge.parse('x'), undefined);
});

test('an optional choice is written as none when empty', () => {
  const preset = orNone(oneOf(['double', 'single'] as const));
  assert.equal(preset.parse('none'), null);
  assert.equal(preset.parse('single'), 'single');
  assert.equal(preset.parse('triple'), undefined);
  assert.equal(preset.format(null), 'none');
});

test('structured values are validated after parsing', () => {
  const pair = json((v) =>
    Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number') ? (v as [number, number]) : undefined,
  );
  assert.deepEqual(pair.parse('[1,2]'), [1, 2]);
  assert.equal(pair.parse('[1,"2"]'), undefined);
  assert.equal(pair.parse('{not json'), undefined);
  assert.equal(pair.format([1, 2]), '[1,2]');
});

test('an empty choice in a link stays empty rather than falling back', () => {
  const preset = orNone(oneOf(['camera', 'projector'] as const));
  assert.equal(readField(new URLSearchParams('preset=none'), 'preset', preset, 'camera'), null);
  assert.equal(readField(new URLSearchParams('preset=bogus'), 'preset', preset, 'camera'), 'camera');
});

test('a missing or unreadable value falls back to the default', () => {
  const params = new URLSearchParams('m1=2&g=lots');
  assert.equal(readField(params, 'm1', num(0.5, 4), 1.5), 2);
  assert.equal(readField(params, 'g', num(1.62, 24.79), 9.81), 9.81);
  assert.equal(readField(params, 'm2', num(0.5, 4), 1), 1);
});

test('a setup round-trips through the share URL', () => {
  const query = setupQuery([
    ['theta1', '140'],
    ['material', 'Ti-6Al-4V'],
    ['parts', '[{"k":"R","v":100}]'],
  ]);
  const url = shareUrl('https://example.org/physics-simulation/', 'double-pendulum', query);
  assert.ok(url.startsWith('https://example.org/physics-simulation/#/sim/double-pendulum?'));
  // HashRouter hands the lab everything after the route's "?"
  const back = new URLSearchParams(url.slice(url.indexOf('?') + 1));
  assert.equal(back.get('theta1'), '140');
  assert.equal(back.get('material'), 'Ti-6Al-4V');
  assert.equal(back.get('parts'), '[{"k":"R","v":100}]');
  assert.equal(shareUrl('https://example.org/', 'ising-model', ''), 'https://example.org/#/sim/ising-model');
});
