import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatNumber, formatText, slugify, timeSeriesTable, toCsv, xyTable } from './csv.ts';

test('numbers keep 10 significant figures without float noise', () => {
  assert.equal(formatNumber(0.1 + 0.2), '0.3');
  assert.equal(formatNumber(9.81), '9.81');
  assert.equal(formatNumber(-0), '0');
  assert.equal(formatNumber(6.62607015e-34), '6.62607015e-34');
  assert.equal(formatNumber(299792458), '299792458');
  assert.equal(formatNumber(1 / 3), '0.3333333333');
  assert.equal(formatNumber(NaN), '');
  assert.equal(formatNumber(Infinity), '');
});

test('text cells are quoted per RFC 4180 and defused as formulas', () => {
  assert.equal(formatText('Kinetic T (J)'), 'Kinetic T (J)');
  assert.equal(formatText('C_D, C_L'), '"C_D, C_L"');
  assert.equal(formatText('say "hi"'), '"say ""hi"""');
  assert.equal(formatText('=1+1'), "'=1+1");
  assert.equal(formatText('-ln[A]'), "'-ln[A]");
  assert.equal(formatText('θ₁ (°)'), 'θ₁ (°)');
});

test('a table becomes CRLF rows with empty cells for missing values', () => {
  const csv = toCsv({ header: ['t (s)', 'x, y'], rows: [[0, 1.5], [0.1, NaN], [0.2, null]] });
  assert.equal(csv, 't (s),"x, y"\r\n0,1.5\r\n0.1,\r\n0.2,\r\n');
});

test('file names are lowercase ASCII slugs', () => {
  assert.equal(slugify('Mechanical Energy: T + V (J)'), 'mechanical-energy-t-v-j');
  assert.equal(slugify('Position expectation ⟨x⟩(t)'), 'position-expectation-x-t');
  assert.equal(slugify('Café résumé'), 'cafe-resume');
  assert.equal(slugify('θ'), 'data');
});

test('time series share the x column and align at the newest sample', () => {
  const table = timeSeriesTable({ label: 'Time', unit: 's', values: [0, 0.1, 0.2] }, [
    { label: 'Kinetic T', unit: 'J', values: [1, 2, 3] },
    { label: 'v_t', unit: 'm/s', values: [7] },
  ]);
  assert.deepEqual(table.header, ['Time (s)', 'Kinetic T (J)', 'v_t (m/s)']);
  assert.deepEqual(table.rows, [
    [0, 1, undefined],
    [0.1, 2, undefined],
    [0.2, 3, 7],
  ]);
});

test('without x, the first column counts samples', () => {
  const table = timeSeriesTable(undefined, [{ label: 'E', values: [5, 6] }]);
  assert.deepEqual(table.header, ['sample', 'E']);
  assert.deepEqual(table.rows, [
    [0, 5],
    [1, 6],
  ]);
});

test('XY series on one grid share an x column', () => {
  const grid = [1, 2, 3];
  const table = xyTable('λ (nm)', 'B_λ', [
    { label: 'Planck', points: grid.map((x) => ({ x, y: x * 2 })) },
    { label: 'Wien', points: grid.map((x) => ({ x, y: x * 3 })) },
  ]);
  assert.deepEqual(table.header, ['λ (nm)', 'Planck: B_λ', 'Wien: B_λ']);
  assert.deepEqual(table.rows, [
    [1, 2, 3],
    [2, 4, 6],
    [3, 6, 9],
  ]);
});

test('XY series on different grids get an x, y column pair each', () => {
  const table = xyTable('V (V)', 'I (pA)', [
    { label: 'fit', points: [{ x: 0, y: 1 }, { x: 1, y: 0 }] },
    { label: 'readings', points: [{ x: 0.5, y: 0.4 }] },
  ]);
  assert.deepEqual(table.header, ['fit: V (V)', 'fit: I (pA)', 'readings: V (V)', 'readings: I (pA)']);
  assert.deepEqual(table.rows, [
    [0, 1, 0.5, 0.4],
    [1, 0, undefined, undefined],
  ]);
});
