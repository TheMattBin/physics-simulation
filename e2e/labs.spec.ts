import { expect, test, type Page } from '@playwright/test';
import { SIMULATIONS } from '../src/simulations/registry.ts';

const READY = SIMULATIONS.filter((s) => s.status === 'ready' && s.component);

/** LabShell's own buttons, exercised separately: the transport bar and the theory panel. */
const SHELL_BUTTONS =
  /^(Play|Pause|Step|Reset|0\.25x|0\.5x|1x|2x|Equations & Theory|Guided Experiments|Model Assumptions|Reveal Physics Takeaway|Hide Takeaway)$/;

/** Collects uncaught exceptions and console.error calls for the lifetime of the page. */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

/** Waits for the next two animation frames, so React commits and the lab's RAF loop draws. */
async function nextFrames(page: Page) {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

/**
 * Distinct colours (quantised to 4 bits per channel) on a 48×48 sample grid of the lab's
 * largest canvas. A canvas that never drew is one flat colour; any real scene has many.
 */
async function largestCanvasColours(page: Page): Promise<number> {
  return page.evaluate(() => {
    const canvases = [...document.querySelectorAll('canvas')];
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

/**
 * Fails on errors logged so far, and on text a broken solver leaks into readouts
 * (`NaN.toFixed(2)`, `(1/0).toFixed(2)`, a missing field). The pattern has no word boundaries
 * because textContent runs a value into its unit ("NaNJ"); the catalog text uses none of
 * these strings.
 */
async function expectHealthy(page: Page, errors: string[], stage: string) {
  expect(errors, `errors ${stage}`).toEqual([]);
  const text = (await page.locator('main').textContent()) ?? '';
  const leak = /NaN|Infinity|undefined/.exec(text);
  const context = leak ? text.slice(Math.max(0, leak.index - 60), leak.index + 20) : '';
  expect(context, `a readout shows "${leak?.[0]}" ${stage}`).toBe('');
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

for (const lab of READY) {
  test(`lab: ${lab.id}`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto(`./#/sim/${lab.id}`);

    // Loads past the Suspense fallback and the error boundary.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(lab.title);
    await expect(page.getByText('Lab failed to start')).toHaveCount(0);

    // Runs for a moment and has drawn a real scene.
    await page.waitForTimeout(800);
    expect(await largestCanvasColours(page), 'the main canvas is blank').toBeGreaterThanOrEqual(4);
    await expectHealthy(page, errors, 'after loading');

    // Transport bar: pause/play, single step, speed, reset.
    const toggle = page.getByRole('button', { name: /^(Play|Pause)$/ });
    await toggle.click();
    await page.getByRole('button', { name: 'Step', exact: true }).click();
    await toggle.click();
    await page.getByRole('button', { name: '2x', exact: true }).click();
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await nextFrames(page);
    await expectHealthy(page, errors, 'after the transport controls');

    // Every enabled slider to its maximum, then its minimum, then back. Sliders can appear
    // or disappear as others change, so re-query each one by position.
    const sliders = page.locator('input[type="range"]');
    const count = await sliders.count();
    for (let i = 0; i < count; i++) {
      const slider = sliders.nth(i);
      if ((await sliders.count()) <= i || !(await slider.isEnabled())) continue;
      const original = await slider.inputValue();
      for (const bound of ['max', 'min'] as const) {
        const value = await slider.getAttribute(bound);
        if (value !== null) await slider.fill(value);
        await nextFrames(page);
      }
      if ((await sliders.count()) > i && (await slider.isEnabled())) await slider.fill(original);
    }
    await page.waitForTimeout(400);
    await expectHealthy(page, errors, 'after the slider sweep');

    // Every other button once, in page order: scenario tabs, presets, toggles, actions. A click
    // can swap the panel (a new scenario's controls), so re-query by position as with sliders.
    const buttons = page.locator('main button');
    const buttonCount = await buttons.count();
    for (let i = 0; i < buttonCount && i < (await buttons.count()); i++) {
      const button = buttons.nth(i);
      const name =
        ((await button.textContent()) ?? '').trim() || ((await button.getAttribute('title')) ?? `button ${i}`);
      if (SHELL_BUTTONS.test(name) || !(await button.isVisible()) || !(await button.isEnabled())) continue;
      await button.click();
      await nextFrames(page);
      expect(errors, `errors after clicking "${name}"`).toEqual([]);
    }
    await page.waitForTimeout(400);
    await expectHealthy(page, errors, 'after clicking every button');

    // Theory panel: every tab renders, and every equation compiles.
    await expect(page.locator('.katex-error'), 'an equation failed to render').toHaveCount(0);
    await page.getByRole('button', { name: 'Guided Experiments' }).click();
    await page.getByRole('button', { name: 'Reveal Physics Takeaway' }).first().click();
    await page.getByRole('button', { name: 'Model Assumptions' }).click();
    expect(errors, 'errors in the theory panel').toEqual([]);
  });
}
