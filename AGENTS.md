# AGENTS.md — PhysLab Repository Guide

This repository hosts **PhysLab**, a client-side interactive dark-mode physics laboratory built for high school and university students and deployed statically to GitHub Pages.

## Quick Commands

- `npm install` — Install dependencies
- `npm run dev` — Start Vite local dev server with HMR
- `npm run build` — Run strict TypeScript check (`tsc -b`, app and tests) and production Vite build (`dist/`)
- `npm test` — Run every solver's `physics.test.ts` with Node's built-in test runner (about 10 s; needs Node ≥ 22.6 for type stripping)
- `npm run test:e2e` — Playwright smoke test of every registered lab against a fresh production build (about 35 s; first run needs `npx playwright install chromium`)
- `npm run preview` — Preview production build locally

Always verify `npm test` and `npm run build` pass with zero failures or TypeScript/Vite errors before committing, and run `npm run test:e2e` after changing a lab's UI or a shared component. CI runs `npm test` and the build on every pull request (`.github/workflows/ci.yml`) and before each deploy; the smoke test runs on pull requests.

## Tech Stack & Hosting Constraints

- **Frontend:** Vite 6 + React 19 + TypeScript (strict) + Tailwind CSS v4
- **Routing:** `HashRouter` (`react-router-dom`) + `base: './'` in `vite.config.ts` so every route and asset works cleanly on GitHub Pages subpaths without server-side rewrites.
- **Math:** KaTeX via `<MathFormula />` (`src/components/MathFormula.tsx`).
- **Deployment:** Automated via `.github/workflows/deploy.yml` on pushes to `main` (tests, then build). Keep everything 100% client-side (no backend dependencies).
- **Offline / PWA:** `pwa/service-worker.js` is compiled into `dist/sw.js` by `servicePrecache()` in `vite.config.ts` and registered in production by `src/main.tsx`, alongside `public/manifest.webmanifest` and app icons in `public/`. First visit precaches the whole build (including every lazy lab chunk and `.woff2` math font) so unvisited labs and shared links open offline; navigations are network-first with a 3 s fallback to the cached shell, and the previous build's cache is kept (`KEEP = 2`) for open tabs across deploys. `playwright.config.ts` blocks service workers globally so network-failure tests stay direct, while `e2e/offline.spec.ts` opts in with `serviceWorkers: 'allow'`.
- **Tests:** `node:test` run with type stripping, no test framework. Solvers import each other with explicit `.ts` extensions (`allowImportingTsExtensions`) so Node can load them directly. Test files are type-checked by `tsconfig.test.json` (with `@types/node`) and excluded from the app's `tsconfig.json`.
- **Smoke tests:** `e2e/labs.spec.ts` (Playwright, Chromium) opens every `ready` lab in `registry.ts`. Each must render its title, draw a non-blank viewport canvas, survive the transport bar, and render all its KaTeX. It then explores the lab's own controls depth-first: every button it can reach (scenario tabs, presets, toggles), every slider pushed to its max and min, and up to 5 options of every `<select>`. After every action there must be no `pageerror`/`console.error` and no `NaN`/`Infinity`/`undefined` in the workspace text. A new lab is covered automatically once registered. `LabShell`'s `data-testid`s (`lab-transport`, `lab-viewport`, `lab-workspace`, `lab-theory`) are how the suite finds its parts; keep them.

## Architecture Overview

```text
src/
├── engine/
│   ├── types.ts        # PhysicsDomain taxonomy (DOMAINS) and SimulationEntry schema
│   ├── integrators.ts  # Generic 4th-order Runge-Kutta (rk4Step) for ODE systems
│   ├── ringBuffer.ts   # Fixed-capacity RingBuffer for 60fps oscilloscope graphs
│   ├── math.ts         # clamp, lerp, syncCanvasSize (HiDPI), thermalColor / thermalRgba
│   ├── csv.ts          # RFC 4180 CSV tables for chart export (tested in csv.test.ts)
│   └── share.ts        # Share-link fields: num/bool/oneOf/orNone/pair/json, parsed and clamped (share.test.ts)
├── testing/
│   └── approx.ts       # assertClose / assertBetween / seededRandom for solver tests
├── components/
│   ├── LabShell.tsx    # Standardized virtual lab layout (transport bar, viewport, telemetry, theory tabs)
│   ├── LivePlot.tsx    # High-FPS Canvas multi-series oscilloscope (+ CSV export against its `x` samples)
│   ├── XYChart.tsx     # Static linear/log x-y diagnostic chart (curves, poles, scatter, reference lines; + CSV export)
│   ├── CsvButton.tsx   # Downloads a chart's data as <lab-id>-<chart-title>.csv (UTF-8 with BOM for Excel)
│   ├── share.tsx       # ShareProvider, useShared / useSharedObject / useSharedRef, LabShell's Share button
│   ├── ParameterSlider.tsx
│   ├── MetricCard.tsx
│   ├── MathFormula.tsx
│   ├── LabErrorBoundary.tsx # Recoverable "lab failed to start" screen (chunk load failure, or a throw during render)
│   └── Navbar.tsx
├── pages/
│   ├── HomePage.tsx        # Catalog grid with domain filters and KaTeX equation previews
│   └── SimulationPage.tsx  # Resolves /sim/:id from registry; Suspense + error boundary around the lazy lab
└── simulations/
    ├── registry.ts         # Central catalog (metadata, KaTeX theory, assumptions, guided experiments); labs are lazy chunks
    ├── double-pendulum/    # Tier 1: RK4 Lagrangian ODE
    ├── projectile-drag/    # Tier 1: RK4 quadratic aerodynamic drag
    ├── newtons-laws/       # Tier 1: Forces, Coulomb friction & FBDs (event-driven exact kinematics)
    ├── heat-engine/        # Tier 1: Thermodynamic cycles (Carnot / Otto) + synced P-V diagram
    ├── entropy-diffusion/  # Tier 2: Many-body hard-sphere gas + spatial grid hashing
    ├── wind-tunnel/        # Tier 3: 2D D2Q9 Lattice Boltzmann fluid solver
    ├── heat-conduction/    # Tier 3: 2D finite-volume Fourier heat diffusion PDE
    ├── wave-interference/  # Tier 3: 2D FDTD scalar wave equation
    ├── charged-particles/  # Tier 1: Lorentz force via Boris pusher (cyclotron, E×B, selector, mass spec)
    ├── quantum-tunneling/  # Tier 3: 1D TDSE, Crank–Nicolson + exactly tracked absorbing boundaries
    ├── quantum-bound-states/ # Tier 2: Eigenstates (analytic + Sturm bisection) with exact spectral evolution
    ├── hydrogen-atom/      # Tier 2: Exact hydrogen orbitals, |ψ|² sampling, dipole selection rules & lifetimes
    ├── electron-double-slit/ # Tier 1: Fresnel-integral diffraction, single-electron detection, which-path duality
    ├── beam-bending/       # Tier 1: Euler–Bernoulli beams (Macaulay closed form), Jourawski shear, von Mises / timber checks
    ├── tensile-test/       # Tier 2: 1D volume-conserving viscoplastic bar — Lüders bands, Considère necking, Bridgman, fracture
    ├── reaction-kinetics/  # Tier 2: Reactive hard-disk gas (periodic, contact-replayed collisions) vs 2D collision theory, Arrhenius
    ├── chemical-equilibrium/ # Tier 1: Ideal-gas equilibria (NO₂/N₂O₄, Haber–Bosch) — Q vs K, Le Chatelier, r_r = r_f·Q/K kinetics
    ├── special-relativity/ # Tier 1: Lorentz boosts, Minkowski diagrams, Rindler Twin Paradox, Barn–Pole & cosmic muons
    ├── black-hole-geodesics/ # Tier 2: Schwarzschild timelike & null geodesics — precession, ISCO, horizon plunge & Einstein rings
    ├── faraday-rlc/        # Tier 1: Faraday dipole induction, Lenz braking, superconducting levitation, AC/DC generator & RLC resonance
    ├── electrostatics-poisson/ # Tier 2: 2D variable-ε Poisson SOR solver — equipotentials, dielectric capacitor, method of images & Faraday cage
    ├── ising-model/        # Tier 2: 2D Ising ferromagnet (Metropolis & Wolff MC) vs exact Onsager T_c, hysteresis & correlations
    ├── orbital-mechanics/  # Tier 1: Exact Kepler (universal-variable) orbits, Hohmann launch windows, CR3BP Lagrange points, Trojans & slingshot
    ├── geometric-optics/   # Tier 1: Exact 2D ray tracing (Snell + Fresnel + TIR, Sellmeier dispersion): lenses/mirrors, prisms, rainbows, fibres
    ├── bernoulli-flow/     # Tier 1: 1D Bernoulli + Darcy/Colebrook meters (ISO 5167), Torricelli & siphon, Poiseuille/Moody pipe flow
    ├── coupled-oscillators/ # Tier 1: Exact modal pendulum chains & driven damped oscillator, 2-DOF tuned mass damper (RK4 vs analytic, Den Hartog)
    ├── sound-waves/        # Tier 1: Exact string & pipe standing waves, Fourier/beats, retarded-time Doppler & Mach cone; Web Audio playback (audio.ts)
    ├── dc-circuits/        # Tier 1: Breadboard circuit builder (MNA + exact modal RC transients), RC energy split, cells' EMF & internal resistance
    ├── radioactive-decay/  # Tier 1: Exact random lifetimes & Poisson counting, decay chains via non-negative matrix exponential (Tc generator, U-238 series), radiocarbon dating; Geiger clicks (geiger.ts)
    ├── rotational-dynamics/ # Tier 1: Exact rolling/slipping race, spinning platform & clutch (L conserved, exact heat), 3D heavy gyroscope (RK4 Euler angles vs exact nutation cubic)
    └── photoelectric-blackbody/ # Tier 1: Einstein photoemission with Fowler–DuBridge collection, noisy picoammeter & Millikan h fit; Planck spectrum, Wien/Stefan–Boltzmann, CIE 1931 blackbody colours
```

## How to Add a New Simulation

1. **Create a self-contained folder** at `src/simulations/<sim-id>/`:
   - `physics.ts` — Pure TypeScript numerical solver (zero React imports) so it can be verified standalone in Node. Import other modules with explicit `.ts` extensions.
   - `physics.test.ts` — `node:test` checks of the solver against known results: closed-form solutions, conservation laws, textbook or measured values. Set tolerances from the numerical error you can explain (and say why in a comment), not loose catch-alls, and seed any randomness (`seededRandom`) so runs are reproducible.
   - `index.tsx` — React component accepting `{ meta: SimulationEntry }`, rendering into `<LabShell>` with Canvas 2D (or WebGL2) visualization, `<MetricCard>` telemetry, `<ParameterSlider>` controls, and optional `<LivePlot>` graphs.
2. **Add a domain (only if needed)** in `src/engine/types.ts` under `PhysicsDomain` and `DOMAINS`.
3. **Register the lab** in `src/simulations/registry.ts` with:
   - `status: 'ready'`, concise `equationPreview`, and `component: lab(() => import('./<sim-id>'), '<Name>Lab')`. Never import a lab statically in the registry: `lab()` keeps each lab in its own chunk, so the catalog page only downloads metadata.
   - Complete `theory`: `overview`, 3–4 KaTeX `equations`, honest physical/numerical `assumptions`, and 3 interactive `experiments` (prompt + takeaway).
4. **Update `README.md`** if adding a major new lab or domain.

## Design & Numerical Conventions

- **Visual Theme:** Sleek dark-mode scientific instrumentation (`#060911` canvas background, `#0b101d` cards, `tabular-nums` monospace readouts). Use consistent semantic colors:
  - Cyan (`#38bdf8`) — velocity, kinematics, cold/CW vorticity
  - Amber (`#f59e0b`) — energy, heat, temperature
  - Coral/Rose (`#fb7185`) — force, drag, pressure, high-T sources
  - Emerald (`#34d399`) — entropy, lift, work, equilibrium
  - Violet/Pink (`#a78bfa` / `#f472b6`) — fields, phase, waves, Reynolds/optics
- **HiDPI Canvas:** Always size canvases with `syncCanvasSize(canvas)` from `src/engine/math.ts` and scale the 2D context by `dpr`.
- **Animation Loop Safety:** Keep `requestAnimationFrame` mounted once in `useEffect` and read live sliders/flags via refs (`paramsRef`, `runningRef`, `speedRef`). Never include parameter-dependent reset callbacks in the RAF `useEffect` dependency array, or dragging sliders will overwrite user values.
- **Numerical Stability:** Prioritize exact conservation laws and analytical clarity over visual hacks. Clamp solver parameters within safe stability bounds (e.g., LBM Mach number $Ma < 0.25$ and $\omega \le 1.94$; explicit 2D Heat CFL $\alpha\Delta t/\Delta x^2 \le 0.25$; 2D FDTD with the isotropic 9-point Laplacian: Courant $c\Delta t/\Delta x < \sqrt{3}/2$).
- **Shareable Setups:** Declare every piece of a lab's setup (scenario, presets, slider values, toggles) with `useShared(key, default, field)` or `useSharedObject(defaults, fields, prefix?)` from `src/components/share.tsx` instead of `useState`; setup kept in a solver ref uses `useSharedRef`. Fields come from `src/engine/share.ts`, with the slider's own range (`num(min, max)`). Run state (playing, the sim clock, measured results, audio) stays in `useState`. The state then starts from the link, so **build the solver's initial state from those values**, never from `DEFAULT_PARAMS` (a `useRef(create(DEFAULT_PARAMS))` silently ignores a link); build heavy solvers once with `useState(() => …)`, not as a `useRef` argument. `e2e/share.spec.ts` checks that every slider survives a share link and that resharing gives the same link.
- **Exportable Plots:** Every `LivePlot` passes `x`: the simulated time (or position, for a profile) of each sample, with a label and unit. Keep it in a `RingBuffer` of the same capacity, and push and clear it wherever the series are pushed and cleared, so the CSV rows line up. Give a series its own `unit` when the plot's `yUnit` doesn't apply to it (`''` for dimensionless or a label that already carries its unit). `XYChart` exports with no extra props.
- **Throttle React State:** Run physics and Canvas drawing at 60fps inside `requestAnimationFrame`, but update React telemetry state every 3–6 frames to avoid unnecessary DOM re-renders.
