import { expect, test, type Page } from '@playwright/test';
import { SIMULATIONS } from '../src/simulations/registry.ts';

const READY = SIMULATIONS.filter((s) => s.status === 'ready' && s.component);

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

/** Every slider's and select's label and value in the lab's controls, in page order. */
async function setupSnapshot(page: Page): Promise<string[]> {
  return page.getByTestId('lab-workspace').evaluate((ws) =>
    [...ws.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input[type="range"], select')]
      .filter((el) => !el.disabled && el.getBoundingClientRect().width > 0)
      .map((el) => {
        const label =
          el instanceof HTMLSelectElement
            ? (el.labels[0]?.textContent ?? '').replace(el.textContent ?? '', '').trim()
            : (el.parentElement?.querySelector('label')?.textContent?.trim() ?? '');
        return `${label} = ${el.value}`;
      }),
  );
}

/**
 * Moves every enabled slider a third of the way along its range (one input event each, as
 * React's onChange expects), so the setup differs from the defaults everywhere.
 */
async function changeEverySlider(page: Page) {
  await page.getByTestId('lab-workspace').evaluate(async (ws) => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const count = ws.querySelectorAll('input[type="range"]').length;
    for (let i = 0; i < count; i++) {
      // Re-query: a slider can reshape the panel (a new material's ranges)
      const el = ws.querySelectorAll<HTMLInputElement>('input[type="range"]')[i];
      if (!el || el.disabled) continue;
      const min = Number(el.min);
      const max = Number(el.max);
      setter.call(el, String(min + (max - min) / 3));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      await frame();
    }
  });
}

for (const lab of READY) {
  test(`share link round-trips: ${lab.id}`, async ({ page, context }) => {
    await page.goto(`./#/sim/${lab.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(lab.title);

    // A non-default scenario when the lab has toolbar tabs: the link must carry it too
    const header = page.locator('main > div > div').first();
    const tabs = header.locator('button:not([data-testid="lab-transport"] button)');
    if ((await tabs.count()) > 1) await tabs.last().click();

    await changeEverySlider(page);
    const before = await setupSnapshot(page);

    await page.getByTestId('lab-transport').getByRole('button', { name: 'Share' }).click();
    const url = await page.evaluate(() => navigator.clipboard.readText());
    expect(url).toContain(`#/sim/${lab.id}`);

    const fresh = await context.newPage();
    await fresh.goto(url);
    await expect(fresh.getByRole('heading', { level: 1 })).toHaveText(lab.title);
    await fresh.waitForTimeout(300);
    expect(await setupSnapshot(fresh)).toEqual(before);

    // Sharing again from the reopened lab gives the same link: every shared value (toggles,
    // presets and solver-held state too, not only the sliders) survived the trip
    await fresh.getByTestId('lab-transport').getByRole('button', { name: 'Share' }).click();
    expect(await fresh.evaluate(() => navigator.clipboard.readText())).toBe(url);
  });
}

/** Opens a hand-written link and returns the link the lab's Share button gives back. */
async function reshare(page: Page, hash: string): Promise<string> {
  await page.goto(`./${hash}`);
  await expect(page.getByText('Lab failed to start')).toHaveCount(0);
  await page.getByTestId('lab-transport').getByRole('button', { name: 'Share' }).click();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  return decodeURIComponent(url.slice(url.indexOf('#')));
}

test('a hand-edited link is clamped to the sliders and bad values fall back to defaults', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // m1 past its slider, g unreadable, θ₁ fine, and a key no lab uses
  const back = await reshare(page, '#/sim/double-pendulum?m1=99&g=lots&theta1=140&zzz=1');
  expect(back).toBe('#/sim/double-pendulum?m1=4&theta1=140');
  await expect(page.getByText('Upper Mass (m₁)').locator('..')).toContainText('4.0');
  expect(errors).toEqual([]);
});

test('a shared breadboard circuit rebuilds part for part', async ({ page }) => {
  // A 6 V cell (with 0.5 Ω inside) driving 100 Ω through a closed switch, around one grid square
  const circuit = '1_b_0_1_6_0.5*2_r_1_10_100*3_s_10_9_0_1*4_w_9_0_0';
  const back = await reshare(page, `#/sim/dc-circuits?preset=custom&circuit=${circuit}`);
  expect(back).toBe(`#/sim/dc-circuits?circuit=${circuit}&preset=custom`);
  // A part off the grid's edges (0 → 2 skips a node) makes the whole circuit invalid
  const bad = await reshare(page, '#/sim/dc-circuits?preset=custom&circuit=1_b_0_2_6_0');
  expect(bad).toBe('#/sim/dc-circuits?preset=custom');
});

test('a quantum state kept in the solver round-trips', async ({ page }) => {
  const state = '{"type":"levels","levels":[2,3]}';
  const back = await reshare(page, `#/sim/quantum-bound-states?state=${encodeURIComponent(state)}`);
  expect(back).toBe(`#/sim/quantum-bound-states?state=${state}`);
});

/** No NaN, Infinity or undefined in the lab's workspace text (see labs.spec.ts). */
async function expectNoLeaks(page: Page) {
  await page.waitForTimeout(400);
  const text = (await page.getByTestId('lab-workspace').textContent()) ?? '';
  expect(text).not.toMatch(/NaN|Infinity|undefined/);
}

test('links asking for a setup no control can make start from a safe one', async ({ page }) => {
  // A packet far outside a 0.3 nm box projects onto nothing: start from the ground state
  const packet = encodeURIComponent('{"type":"packet","x0":4,"sigma":0.04,"k0":0}');
  expect(await reshare(page, `#/sim/quantum-bound-states?L=0.3&state=${packet}`)).toBe(
    '#/sim/quantum-bound-states?L=0.3&state={"type":"levels","levels":[1]}',
  );
  await expectNoLeaks(page);
  // f₂ = 0 is no lens at all: the slider's |f₂| ≥ 3 cm rule applies (and the object moves
  // out to the two-lens layout's nearest distance, as the controls would move it)
  expect(await reshare(page, '#/sim/geometric-optics?lens.element=two-lens&lens.f2=0')).toBe(
    '#/sim/geometric-optics?lens.element=two-lens&lens.f2=3&lens.objectDist=24',
  );
  await expectNoLeaks(page);
});

test('a Haber–Bosch setup reshares unchanged', async ({ page }) => {
  // Switching system sets V to the reactor's gas-law volume (about 300 mL, past the NO₂
  // syringe's 100 mL), which the link carries though only the syringe uses it
  await page.goto('./#/sim/chemical-equilibrium');
  await page.getByRole('button', { name: 'Haber–Bosch (NH₃)' }).click();
  await page.getByTestId('lab-transport').getByRole('button', { name: 'Share' }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const first = decodeURIComponent(link.slice(link.indexOf('#')));
  expect(first).toMatch(/V=\d{3}/);
  expect(await reshare(page, first)).toBe(first);
});
