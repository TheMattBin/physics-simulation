import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { SIMULATIONS } from '../src/simulations/registry.ts';

const READY = SIMULATIONS.filter((s) => s.status === 'ready' && s.component);

/** Upper bound on button clicks per lab, so a button whose label changes on every click can't loop forever. */
const MAX_CLICKS = 150;

/**
 * Explore passes per lab. Scenario tabs come first in page order, so the first pass can switch
 * away from the default scenario before clicking its controls; later passes reload the lab
 * and click whatever was seen but never clicked.
 */
const MAX_PASSES = 3;

/** Options tried per select. Each can be costly (a new hydrogen orbital is resampled), so long lists are thinned. */
const MAX_OPTIONS = 5;

/** Collects uncaught exceptions and console.error calls for the lifetime of the page. */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

/**
 * Distinct colours (quantised to 4 bits per channel) on a 48×48 sample grid of the largest
 * canvas in LabShell's viewport. A canvas that never drew is one flat colour; a scene has many.
 */
async function viewportColours(page: Page): Promise<number> {
  return page.getByTestId('lab-viewport').evaluate((viewport) => {
    const canvases = [...viewport.querySelectorAll('canvas')];
    const main = canvases.reduce<HTMLCanvasElement | null>(
      (best, c) => (!best || c.width * c.height > best.width * best.height ? c : best),
      null,
    );
    if (!main || main.width === 0 || main.height === 0) return 0;
    const N = 48;
    const probe = document.createElement('canvas');
    probe.width = N;
    probe.height = N;
    const ctx = probe.getContext('2d');
    if (!ctx) return 0;
    ctx.drawImage(main, 0, 0, N, N);
    const data = ctx.getImageData(0, 0, N, N).data;
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4) {
      seen.add(((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4));
    }
    return seen.size;
  });
}

/** Text a broken solver leaks into readouts: `NaN.toFixed(2)`, `(1/0).toFixed(2)`, a missing field. */
const LEAK = /NaN|Infinity|undefined/;

type ControlKind = 'button' | 'slider' | 'select';

interface Control {
  /** Label (sliders: label|min|max; unlabelled selects: their option values), plus #n when it repeats on screen. */
  sig: string;
  usable: boolean;
  /** A select's option values. */
  options: string[];
}

interface Probe {
  /** The lab's controls of the probed kind, after the action. */
  controls: Control[];
  /** False when no usable control had the requested signature (it vanished or was disabled). */
  acted: boolean;
  /** A slider's or select's value before the action. */
  previous: string | null;
  /** Workspace text around a leaked NaN/Infinity/undefined, or ''. */
  leak: string;
}

type Action = { sig: string; click: true } | { sig: string; value: 'max' | 'min' | (string & {}) };

/**
 * One round trip into the page: optionally click a button or set a slider or select (by
 * signature), wait two frames so React commits and the RAF loop draws (also after an earlier
 * click), then list the lab's own controls and scan the workspace for leaked text. Controls exclude LabShell's transport bar and theory
 * panel, which are tested separately; the workspace (viewport, plots, telemetry, controls)
 * excludes the theory text. The leak pattern has no word boundaries because textContent runs
 * a value into its unit ("NaNJ").
 */
async function probe(page: Page, kind: ControlKind, action?: Action): Promise<Probe> {
  return page.locator('main').evaluate(
    async (main, [kind, action, leakSource]) => {
      const list = () => {
        const selector = kind === 'button' ? 'button' : kind === 'slider' ? 'input[type="range"]' : 'select';
        const elements = [
          ...main.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>(selector),
        ].filter(
          (el) => !el.closest('[data-testid="lab-transport"], [data-testid="lab-theory"]'),
        );
        const repeats = new Map<string, number>();
        return elements.map((el) => {
          const options = el instanceof HTMLSelectElement ? [...el.options].map((o) => o.value) : [];
          let label: string;
          if (el instanceof HTMLButtonElement) {
            label = (el.textContent ?? '').trim() || el.title || el.getAttribute('aria-label') || '(unlabelled)';
          } else if (el instanceof HTMLSelectElement) {
            // A wrapping <label> also contains the option texts; keep only its own words.
            const own = (el.labels[0]?.textContent ?? '').replace(el.textContent ?? '', '').trim();
            // Labelled selects are visited once, though their options may change with the scenario.
            label = own || `(unlabelled)|${options.join(',')}`;
          } else {
            label = `${el.parentElement?.querySelector('label')?.textContent?.trim() ?? '(unlabelled)'}|${el.min}|${el.max}`;
          }
          const n = (repeats.get(label) ?? 0) + 1;
          repeats.set(label, n);
          const box = el.getBoundingClientRect();
          const usable =
            !el.disabled && box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
          return { el, sig: n > 1 ? `${label}#${n}` : label, usable, options };
        });
      };

      let acted = false;
      let previous: string | null = null;
      const hit = action ? list().find((c) => c.usable && c.sig === action.sig) : undefined;
      if (action && hit) {
        const el = hit.el;
        if ('click' in action) {
          el.click();
        } else if (!(el instanceof HTMLButtonElement)) {
          previous = el.value;
          let value = action.value;
          if (el instanceof HTMLInputElement && value === 'max') value = el.max;
          if (el instanceof HTMLInputElement && value === 'min') value = el.min;
          // React tracks the value it last rendered; the native setter makes the change visible to it.
          // One event only (what React's onChange listens for): a second would re-read the DOM
          // value after React rendered, and the browser has already clamped a bad value (NaN) away.
          const isSelect = el instanceof HTMLSelectElement;
          const proto = isSelect ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
          el.dispatchEvent(new Event(isSelect ? 'change' : 'input', { bubbles: true }));
        }
        acted = true;
      }
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

      const text = main.querySelector('[data-testid="lab-workspace"]')?.textContent ?? '';
      const leak = new RegExp(leakSource).exec(text);
      return {
        controls: list().map(({ sig, usable, options }) => ({ sig, usable, options })),
        acted,
        previous,
        leak: leak ? text.slice(Math.max(0, leak.index - 60), leak.index + 20) : '',
      };
    },
    [kind, action ?? null, LEAK.source] as const,
  );
}

/** Fails on errors logged so far and on leaked readout text, naming the stage. */
function expectHealthy(result: Probe, errors: string[], stage: string) {
  expect(errors, `errors ${stage}`).toEqual([]);
  expect(result.leak, `a readout shows NaN, Infinity or undefined ${stage}`).toBe('');
}

/**
 * Pushes every usable slider not yet in `visited` to its maximum and then its minimum, and
 * moves every new select through each of its options, checking health at each value, then puts
 * the control back. Run after every click, so the inputs that a scenario tab, toggle or select
 * option reveals get their turn too.
 */
async function visitNewInputs(page: Page, visited: Set<string>, errors: string[]) {
  for (const kind of ['slider', 'select', 'slider'] as const) {
    let controls = (await probe(page, kind)).controls;
    for (;;) {
      const next = controls.find((c) => c.usable && !visited.has(c.sig));
      if (!next) break;
      visited.add(next.sig);
      const values = kind === 'slider' ? ['max', 'min'] : spread(next.options, MAX_OPTIONS);
      let original: string | null = null;
      for (const value of values) {
        const result = await probe(page, kind, { sig: next.sig, value });
        if (!result.acted) break;
        original ??= result.previous;
        expectHealthy(result, errors, `with ${kind} "${next.sig}" at ${value}`);
        // A select option can reveal sliders of its own (another fluid's or material's inputs).
        if (kind === 'select') await visitNewInputs(page, visited, errors);
      }
      controls = (await probe(page, kind, original === null ? undefined : { sig: next.sig, value: original })).controls;
    }
  }
}

/** Up to `n` items spread evenly over `items`, always keeping the first and the last. */
function spread<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items;
  return Array.from({ length: n }, (_, i) => items[Math.round((i * (items.length - 1)) / (n - 1))]);
}

/** Shared across passes: what each lab test has already seen, clicked and visited. */
interface Exploration {
  clicked: Set<string>;
  visited: Set<string>;
  /** Click number at which each button signature first appeared. */
  firstSeen: Map<string, number>;
  clicks: number;
}

/**
 * Clicks the lab's own buttons one at a time, depth-first: among the unclicked buttons on
 * screen it takes the one that appeared most recently (a scenario's presets before the next
 * scenario tab), then visits whatever new sliders and selects the click revealed. A button
 * that disables itself before its turn (a closing launch window) is skipped.
 */
async function explore(page: Page, state: Exploration, errors: string[]) {
  await visitNewInputs(page, state.visited, errors);
  let buttons = (await probe(page, 'button')).controls;
  while (state.clicks < MAX_CLICKS) {
    for (const b of buttons) if (!state.firstSeen.has(b.sig)) state.firstSeen.set(b.sig, state.clicks);
    const candidates = buttons.filter((b) => b.usable && !state.clicked.has(b.sig));
    if (candidates.length === 0) return;
    const seen = (b: Control) => state.firstSeen.get(b.sig)!;
    const next = candidates.reduce((best, b) => (seen(b) > seen(best) ? b : best));
    state.clicked.add(next.sig);
    state.clicks++;
    const result = await probe(page, 'button', { sig: next.sig, click: true });
    expectHealthy(result, errors, `after clicking "${next.sig}"`);
    await visitNewInputs(page, state.visited, errors);
    buttons = (await probe(page, 'button')).controls;
  }
}

test('catalog lists every ready lab', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('./');
  await expect(page.getByText(`${READY.length} Live Labs`)).toBeVisible();
  for (const lab of READY) {
    await expect(page.locator(`a[href="#/sim/${lab.id}"]`).first(), lab.id).toBeAttached();
  }
  await expect(page.locator('.katex-error'), 'an equation preview failed to render').toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an unknown lab id shows the not-found page', async ({ page }) => {
  await page.goto('./#/sim/no-such-lab');
  await expect(page.getByText('404 · Lab Not Found')).toBeVisible();
});

test('a lab chunk that fails to load shows the recoverable error screen', async ({ page }) => {
  await page.route('**/assets/double-pendulum-*.js', (route) => route.abort());
  await page.goto('./#/sim/double-pendulum');
  await expect(page.getByText('Lab failed to start')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
});

/** Clicks the CSV button of the chart titled `title` and returns the file's name and rows. */
async function downloadChartCsv(page: Page, title: string) {
  const chart = page
    .locator('h4', { hasText: title })
    .locator('xpath=ancestor::div[contains(@class, "rounded-xl")][1]');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    chart.getByRole('button', { name: 'CSV' }).click(),
  ]);
  const text = await readFile(await download.path(), 'utf8');
  expect(text.startsWith('\uFEFF'), 'UTF-8 byte-order mark for Excel').toBe(true);
  const rows = text.slice(1).trimEnd().split('\r\n').map((line) => line.split(','));
  // An empty cell is missing data, not 0
  const cell = (c: string) => (c === '' ? NaN : Number(c));
  return { name: download.suggestedFilename(), header: rows[0], data: rows.slice(1).map((r) => r.map(cell)) };
}

test('a live plot exports its samples against simulated time', async ({ page }) => {
  await page.goto('./#/sim/double-pendulum');
  await page.waitForTimeout(1500);
  const csv = await downloadChartCsv(page, 'Mechanical Energy Conservation');
  expect(csv.name).toBe('double-pendulum-mechanical-energy-conservation.csv');
  expect(csv.header).toEqual(['Time (s)', 'Total E = T + V (J)', 'Kinetic T (J)', 'Potential V (J)']);
  expect(csv.data.length).toBeGreaterThan(20);
  for (const [i, [t, total, kinetic, potential]] of csv.data.entries()) {
    if (i > 0) expect(t, 'time never runs backwards').toBeGreaterThanOrEqual(csv.data[i - 1][0]);
    // Undamped by default: E = T + V in every row, and E constant (RK4 drift ≪ 0.1 %)
    expect(Math.abs(kinetic + potential - total)).toBeLessThan(1e-6 * Math.abs(total) + 1e-9);
    expect(Math.abs(total - csv.data[0][1])).toBeLessThan(1e-3 * Math.abs(csv.data[0][1]));
  }
  expect(csv.data.at(-1)![0]).toBeGreaterThan(csv.data[0][0]);
});

test('a static chart exports each series against its x axis', async ({ page }) => {
  await page.goto('./#/sim/sound-waves');
  const csv = await downloadChartCsv(page, 'What the bridge hears');
  expect(csv.name).toMatch(/^sound-waves-what-the-bridge-hears.*\.csv$/);
  // Its series sit on different x grids, so each gets an x, y column pair
  expect(csv.header.slice(0, 2)).toEqual(['harmonics: frequency (Hz)', 'harmonics: relative amplitude']);
  expect(csv.data.length).toBeGreaterThan(0);
  // One row per harmonic (the sticks' real values, not the three points that draw each stick)
  const harmonics = csv.data.filter((r) => Number.isFinite(r[0]));
  expect(harmonics.every(([, y]) => Number.isFinite(y) && y > 0), 'every harmonic has an amplitude').toBe(true);
  expect(new Set(harmonics.map(([f]) => f)).size, 'each frequency once').toBe(harmonics.length);
});

for (const lab of READY) {
  test(`lab: ${lab.id}`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto(`./#/sim/${lab.id}`);

    // Loads past the Suspense fallback and the error boundary.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(lab.title);
    await expect(page.getByText('Lab failed to start')).toHaveCount(0);

    // Runs for a moment and has drawn a real scene.
    await page.waitForTimeout(800);
    expect(await viewportColours(page), 'the viewport canvas is blank').toBeGreaterThanOrEqual(4);
    expectHealthy(await probe(page, 'button'), errors, 'after loading');

    // Transport bar: pause/play, single step, speed, reset.
    const transport = page.getByTestId('lab-transport');
    const toggle = transport.getByRole('button', { name: /^(Play|Pause)$/ });
    await toggle.click();
    await transport.getByRole('button', { name: 'Step', exact: true }).click();
    await toggle.click();
    await transport.getByRole('button', { name: '2x', exact: true }).click();
    await transport.getByRole('button', { name: 'Reset', exact: true }).click();
    expectHealthy(await probe(page, 'button'), errors, 'after the transport controls');

    // Every control the lab shows, in every scenario the explorer can reach.
    const state: Exploration = { clicked: new Set(), visited: new Set(), firstSeen: new Map(), clicks: 0 };
    for (let pass = 1; pass <= MAX_PASSES; pass++) {
      if (pass > 1) {
        const missed = [...state.firstSeen.keys()].some((sig) => !state.clicked.has(sig));
        if (!missed || state.clicks >= MAX_CLICKS) break;
        await page.reload();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(lab.title);
      }
      const before = state.clicks;
      await explore(page, state, errors);
      if (pass > 1 && state.clicks === before) break;
    }
    await page.waitForTimeout(400);
    expectHealthy(await probe(page, 'button'), errors, 'after exploring every control');

    // Theory panel: every tab renders, and every equation compiles.
    const theory = page.getByTestId('lab-theory');
    await expect(theory.locator('.katex-error'), 'an equation failed to render').toHaveCount(0);
    await theory.getByRole('button', { name: 'Guided Experiments' }).click();
    await theory.getByRole('button', { name: 'Reveal Physics Takeaway' }).first().click();
    await theory.getByRole('button', { name: 'Model Assumptions' }).click();
    expect(errors, 'errors in the theory panel').toEqual([]);
  });
}
