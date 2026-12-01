import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const CI = Boolean(process.env.CI);

/**
 * Browser smoke tests (`npm run test:e2e`): every lab in the registry must load from the
 * production build, draw, survive its controls, and log no errors. Solver accuracy is
 * covered by the per-lab `physics.test.ts` files; this suite checks what they cannot reach.
 */
export default defineConfig({
  testDir: 'e2e',
  // Some solvers are heavy (LBM, Poisson SOR, Ising); keep two labs at a time on CI's small runners.
  workers: CI ? 2 : undefined,
  fullyParallel: true,
  forbidOnly: CI,
  retries: 0,
  timeout: 60_000,
  reporter: CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    viewport: { width: 1400, height: 1000 },
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 1000 } } }],
  // Build (about 3 s) so the suite never serves a stale dist/, then serve it like GitHub Pages would.
  webServer: {
    command: `npx vite build --logLevel warn && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !CI,
    timeout: 120_000,
  },
});
