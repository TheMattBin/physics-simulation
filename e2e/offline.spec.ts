import { expect, test, type Page } from '@playwright/test';
import { SIMULATIONS } from '../src/simulations/registry.ts';

const READY = SIMULATIONS.filter((s) => s.status === 'ready' && s.component);

test.use({ serviceWorkers: 'allow' });

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function waitForControllingSw(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
      });
    }
  });
}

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

test('web app manifest and icons are served with valid metadata', async ({ page, request }) => {
  await page.goto('./');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', './manifest.webmanifest');
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', './icon.svg');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', './apple-touch-icon.png');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#060911');

  const manifestRes = await request.get('./manifest.webmanifest');
  expect(manifestRes.ok()).toBe(true);
  const manifest = (await manifestRes.json()) as {
    name: string;
    short_name: string;
    display: string;
    start_url: string;
    icons: { src: string; type: string; purpose: string }[];
  };
  expect(manifest.short_name).toBe('PhysLab');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('./');
  expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);

  for (const src of ['apple-touch-icon.png', ...manifest.icons.map((i) => i.src)]) {
    const res = await request.get(`./${src}`);
    expect(res.ok(), src).toBe(true);
    expect((await res.body()).byteLength, src).toBeGreaterThan(200);
  }
});

test('first visit precaches every lab so unvisited labs and share links work offline', async ({ page, context }) => {
  const errors = trackErrors(page);
  await page.goto('./');
  await expect(page.getByText(`${READY.length} Live Labs`)).toBeVisible();
  await waitForControllingSw(page);

  const cached = await page.evaluate(async () => {
    const keys = await caches.keys();
    const physlab = keys.filter((k) => k.startsWith('physlab-'));
    const cache = await caches.open(physlab[0]);
    const urls = (await cache.keys()).map((r) => new URL(r.url).pathname);
    return { keys: physlab, urls };
  });
  expect(cached.keys).toHaveLength(1);
  expect(cached.keys[0]).toMatch(/^physlab-[0-9a-f]{12}$/);
  expect(cached.urls.some((u) => u.endsWith('/'))).toBe(true);
  expect(cached.urls.some((u) => u.endsWith('.woff') || u.endsWith('.ttf'))).toBe(false);
  for (const lab of READY) {
    expect(
      cached.urls.some((u) => u.includes(`/assets/${lab.id}-`)),
      `missing precached chunk for ${lab.id}`,
    ).toBe(true);
  }

  await context.setOffline(true);

  // Full page reload while offline hits the navigation fallback to cached index.html
  await page.reload();
  await expect(page.getByText(`${READY.length} Live Labs`)).toBeVisible();
  expect(errors).toEqual([]);

  // Brand-new offline tab opening a shared setup of a lab never visited while online
  const fresh = await context.newPage();
  const freshErrors = trackErrors(fresh);
  await fresh.goto('./#/sim/quantum-tunneling?E0=4.5');
  await expect(fresh.getByRole('heading', { level: 1 })).toHaveText('Quantum Tunneling & Wave Packets');
  await expect(fresh.getByText('Lab failed to start')).toHaveCount(0);
  await fresh.waitForTimeout(600);
  expect(await viewportColours(fresh), 'offline viewport canvas is blank').toBeGreaterThanOrEqual(4);
  await expect(fresh.locator('.katex-error')).toHaveCount(0);
  await expect(fresh.getByText('Packet Energy (E₀)').locator('..')).toContainText('4.50');

  // Switch to a second unvisited lab while still offline
  await fresh.goto('./#/sim/rotational-dynamics');
  await expect(fresh.getByRole('heading', { level: 1 })).toHaveText(
    'Rotational Dynamics: Rolling Races, Angular Momentum & Gyroscopes',
  );
  await fresh.waitForTimeout(500);
  expect(await viewportColours(fresh)).toBeGreaterThanOrEqual(4);
  expect(freshErrors).toEqual([]);
});

test('keeps the previous build cache for open tabs and drops older physlab caches only', async ({ page, context }) => {
  // Open a static JSON file first so we share the origin before sw.js is registered
  await page.goto('./manifest.webmanifest');
  await page.evaluate(async () => {
    const oldest = await caches.open('physlab-000000000001');
    await oldest.put('./assets/two-deploys-ago.js', new Response('old', { headers: { 'content-type': 'text/javascript' } }));
    const prev = await caches.open('physlab-000000000002');
    await prev.put('./assets/prev-deploy-chunk.js', new Response('export default 42;', { headers: { 'content-type': 'text/javascript' } }));
    const otherRepo = await caches.open('other-github-pages-repo-v1');
    await otherRepo.put('./assets/foreign-only.js', new Response('poisoned', { headers: { 'content-type': 'text/javascript' } }));
  });

  await page.goto('./');
  await waitForControllingSw(page);

  const keys = await page.evaluate(() => caches.keys());
  expect(keys).not.toContain('physlab-000000000001');
  expect(keys).toContain('physlab-000000000002');
  expect(keys).toContain('other-github-pages-repo-v1');
  expect(keys.filter((k) => k.startsWith('physlab-'))).toHaveLength(2);

  await context.setOffline(true);
  const body = await page.evaluate(async () => (await fetch('./assets/prev-deploy-chunk.js')).text());
  expect(body).toBe('export default 42;');
  const foreignReached = await page.evaluate(async () =>
    fetch('./assets/foreign-only.js').then(() => true, () => false),
  );
  expect(foreignReached, 'must never serve entries from non-physlab caches on the same origin').toBe(false);
});
