import { defineConfig, devices } from '@playwright/test';

// Not 4173 (`npm run preview`'s default), so the suite never talks to a preview of an older build.
const PORT = 4317;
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
  // Each lab test explores every control (up to 150 clicks plus slider sweeps).
  timeout: 120_000,
  reporter: CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    viewport: { width: 1400, height: 1000 },
    // Offline mode has its own spec (e2e/offline.spec.ts, which opts in with 'allow'); blocking
    // the service worker elsewhere lets route.abort() test chunk-load failures directly.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 1000 } } }],
  // Always build first (about 3 s) and never reuse a running server, so the suite can't test a stale dist/.
  webServer: {
    command: `npx vite build --logLevel warn && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
