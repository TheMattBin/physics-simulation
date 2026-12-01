# PhysLab — Interactive Physics Visualizations

A sleek, dark-mode interactive physics laboratory built for high school and university students. Explore live numerical solvers, real-time synchronized telemetry and phase diagrams, and the mathematical theory behind each phenomenon—running 100% client-side in the browser.

Every chart has a **CSV** button that downloads the data on screen (live plots against simulated time), ready for Excel, Google Sheets or Python. Every lab has a **Share** button that copies a link reopening it with the same scenario and settings, so a teacher can hand a whole class one starting point (a built circuit, a mystery carbon sample, a mistuned damper). After one visit, PhysLab can be **installed as an app** and works **100% offline**—every lab and equation font is precached in the background, so classroom Wi-Fi dropouts never interrupt a session.

## Live Simulations

- **Classical Mechanics — Double Pendulum & Deterministic Chaos**
  4th-order Runge–Kutta (RK4) Lagrangian solver with live Kinetic / Potential / Total Energy conservation plots, velocity vectors, and a Δθ₁ = 0.001 rad Chaos Shadow Twin.
- **Statistical Mechanics — Entropy & The Arrow of Time**
  Many-body hard-sphere elastic gas chamber with O(N) spatial hashing, coarse-grained Boltzmann/Shannon entropy S(t), live 2D Maxwell–Boltzmann speed distribution histogram, and Loschmidt velocity reversal (`v → −v`).
- **Statistical Mechanics — 2D Ising Ferromagnet: Curie Phase Transition & Criticality**
  Checkerboard Metropolis and O(N)-work Wolff single-cluster Monte Carlo on a 128×128 periodic spin lattice benchmarked against Onsager and Yang's exact 2D critical temperature (`T_c ≈ 2.269`), spontaneous magnetization `(1 − sinh⁻⁴(2/T))^(1/8)`, and elliptic-integral internal energy `u(T)`. Includes ferromagnetic vs. antiferromagnetic Néel order, droplet painting, dynamic magnetic hysteresis loops `m(h)`, thermal quench coarsening, and radial spin–spin correlation `G(r)` against the critical `r^(−1/4)` power law.
- **Thermodynamics — Heat Engines (Carnot & Otto)**
  Animated piston-cylinder with thermal reservoirs synchronized to a real-time P–V diagram, shaded net work area `W = ∮ P dV`, and live efficiency comparison against the Carnot ceiling.
- **Fluid Dynamics — 2D Wind Tunnel & Vortex Shedding**
  Real-time D2Q9 Lattice Boltzmann fluid solver with cylinder, NACA airfoil (adjustable angle of attack), teardrop, flat plate, car coupe, and freehand paint/erase obstacles; visualizes vorticity curl, velocity, pressure fields, smoke streamlines, and live momentum-exchange drag (`C_D`) and lift (`C_L`).
- **Fluid Dynamics — Bernoulli & Pipe Flow: Venturi Meters, Draining Tanks & Viscous Losses**
  One-dimensional steady flow through a Venturi tube or orifice plate with piezometer and Pitot tubes, hydraulic and energy grade lines, ISO 5167 discharge coefficients (as-cast Venturi, Reader-Harris/Gallagher orifice), Darcy–Weisbach/Colebrook friction, diffuser and Borda–Carnot losses, and throat cavitation; Torricelli jets and exact draining curves with real orifice coefficients; a siphon with its vapour-pressure crest limit; and Reynolds' dye experiment with laminar vs. turbulent profiles, Hagen–Poiseuille pressure drop and a live Moody chart.
- **Classical Mechanics — Projectile Motion & Quadratic Air Drag**
  Simultaneous vacuum vs. quadratic-drag RK4 solver with headwind/tailwind control, optimal-angle sweep curves, live velocity/drag vectors, and speed decay toward terminal velocity.
- **Classical Mechanics — Newton's Laws: Forces, Friction & Free-Body Diagrams**
  Block on a ramp, push on a table, ramp with a hanging mass, and an Atwood machine, all solved with event-driven exact kinematics. Includes live free-body diagrams with optional gravity components, a ΣF = ma ledger, an automatic push ramp that shows the static-to-kinetic friction drop, nudges for Newton's 1st law, and Newton's 3rd-law force pairs.
- **Classical Mechanics — Rotational Dynamics: Rolling Races, Angular Momentum & Gyroscopes**
  A block, solid sphere, cylinder, hollow sphere and hoop race down a ramp with exact rolling-or-slipping kinematics (t ∝ √(1 + I/mR²), the grip each needs, slip heat), a spinning platform where pulling in weights trades inertia for spin and the arms' work equals ΔK, a coaxial clutch that shares angular momentum and turns ½ I_red Δω² into heat, and a 3D heavy gyroscope (RK4 on the Euler-angle equations) whose precession and cusp, loop and wave nutation match the exact cubic turning points, period and mean precession, with a live effective potential.
- **Thermodynamics — 2D Heat Equation & Thermal Diffusion**
  Interactive finite-volume 2D PDE sandbox supporting Copper, Steel, Glass, and adiabatic insulators; paint 100°C heat sources, 0°C sinks, and baffles while inspecting live Fourier heat flux vectors (`q = −k∇T`) and hover temperature probes.
- **Waves & Optics — Wave Interference & Double-Slit Optics**
  2D FDTD scalar wave tank demonstrating Young's double-slit fringes, coherent point sources with phase shifting, single-slit diffraction, and Snell's Law refraction with a real-time optical detector screen `I(y)`.
- **Waves & Optics — Geometric Optics: Lenses, Mirrors, Dispersion & Fibre Optics**
  Exact 2D ray tracer (vector Snell's law, Fresnel equations, total internal reflection) with real Sellmeier dispersion for BK7, flint glasses, silica, PMMA, diamond and water. Drag an object in front of ideal or real lenses and mirrors (thin-lens prediction vs. traced best focus, principal rays, wavefronts of equal optical path, spherical and chromatic aberration, parabolic vs. spherical mirrors, telescope and microscope); Fresnel reflectance with Brewster and critical angles; prism minimum deviation and spectra; primary and secondary rainbows from Descartes rays in a raindrop; and step-index vs. graded-index fibres with acceptance cones, bend losses and modal dispersion per km.
- **Waves & Optics — Sound & Standing Waves: Strings, Pipes, Beats & the Doppler Effect**
  Exact Fourier-mode strings (pluck, hammer or a single standing wave) with real guitar, violin, bass and piano strings, including the stiffness that sharpens piano overtones; open and closed air columns with end corrections and the speed of sound from temperature; Fourier synthesis with the Gibbs overshoot and two-tone beats; and a moving source solved in retarded time (Doppler shift, Mach cone, sonic boom). Every scenario can be heard through Web Audio, rendered from the same solution that is drawn.
- **Electromagnetism — Charged Particles in E & B Fields**
  Boris-pusher solver for the Lorentz force with real particles in SI units: cyclotron orbits (with an opposite-charge twin), E × B drift, a crossed-field velocity selector with a live speed spectrum, and a Bainbridge mass spectrometer that resolves the neon isotopes Ne-20, Ne-21 and Ne-22.
- **Electromagnetism — Faraday Induction, Lenz Braking & RLC Resonance**
  Exact axial-dipole Faraday flux linkage (`ℰ = −N dΦ/dt`) and electromagnetic reciprocity (`F_z = −G(z)I`) with energy conserved to a few nanojoules in flight: drop or hand-drag a magnet through copper vs. lossless superconducting coils (magnetic levitation), compare AC slip rings with a DC split-ring commutator on a rotating dynamo, and sweep a series RLC circuit through resonance with live rotating phasors and Bode curves.
- **Electromagnetism — Electrostatics, Conductors & 2D Poisson Solver**
  Real-time Red–Black SOR solver for `∇·(ε_r∇V) = −ρ/ε₀` with marching-squares equipotentials and RK2 streamlines: draggable dipole/quadrupole charges with an inertial test probe, a parallel-plate capacitor with a sliding dielectric slab, Method-of-Images surface-charge verification (`σ_PDE(y)` vs. exact Lorentzian), and Faraday-cage shielding vs. lightning-rod tip enhancement.
- **Electromagnetism — DC Circuits: Kirchhoff's Laws, RC Charging & Internal Resistance**
  A breadboard circuit builder (wires, resistors, bulbs, batteries with internal resistance, capacitors, switches, ammeters and voltmeters) solved by modified nodal analysis, with colour-coded potentials, moving charges, Kirchhoff's junction rule checked at any node and short circuits flagged. Capacitor voltages advance exactly through the circuit's own time constants. A textbook RC circuit shows where the energy goes (half the battery's work always heats the resistor, 1/N of it when charging in N steps), and real cells from a lemon to a car battery show terminal voltage, maximum power transfer and the V–I practical, with a least-squares fit for EMF and internal resistance.
- **Quantum Mechanics — Quantum Tunneling & Wave Packets**
  Crank–Nicolson solver for the 1D time-dependent Schrödinger equation (electron, nm/eV/fs units) with exactly tracked absorbing boundaries: free-packet spreading versus σ(t) theory, tunneling and above-barrier reflection, and resonant tunneling through a double barrier, with a live transmission spectrum T(E) and a classical-particle comparison.
- **Quantum Mechanics — Bound States & Energy Quantization**
  Exact spectral time evolution in a particle-in-a-box, harmonic oscillator, finite well and double well (analytic and Sturm-bisection eigenstates): clickable energy-level superpositions, energy and position measurements with collapse, double-well tunneling oscillations, coherent states, and a quantum revival with a live space-time "quantum carpet".
- **Quantum Mechanics — Schrödinger's Hydrogen Atom & Orbitals**
  Exact hydrogen eigenfunctions (n ≤ 4, real s/p/d/f orbitals) rendered as rotatable |ψ|²-sampled electron clouds and nodal slices, Bohr-orbit comparison, radial probability P(r), superpositions whose charge cloud oscillates at ΔE/h, computed dipole selection rules and radiative lifetimes, and an emission spectrum built photon by photon.
- **Quantum Mechanics — Electron Double Slit: Wave–Particle Duality**
  Electrons detected one at a time build an interference pattern (Bach et al. 2013 geometry). Exact Fresnel-integral diffraction from near field to far field, slit closing, a which-path detector obeying Englert's V² + D² ≤ 1, and a live histogram against the |ψ|² prediction.
- **Quantum Mechanics — Photons: The Photoelectric Effect & Blackbody Radiation**
  A vacuum phototube with seven cathode metals, a monochromator and mercury-lamp lines, a retarding voltage and a noisy picoammeter: the threshold frequency, a current set by brightness but a stopping voltage set by colour, Fowler–DuBridge retarding curves with a √I extrapolation, and a Millikan plot that measures h (and shows why reading "where the current hits zero" comes out biased low). The Planck spectrum from 2.7 K to 40,000 K against Rayleigh–Jeans and Wien, Wien's displacement and Stefan–Boltzmann laws, CIE 1931 blackbody colours, photons sampled one by one, and the energy-per-mode picture of the ultraviolet catastrophe.
- **Nuclear Physics — Radioactive Decay: Half-Life, Decay Chains & Radiocarbon Dating**
  Real isotopes from radon-220 to uranium-238, each nucleus given an exact random lifetime, with a Geiger counter you can hear, classroom background, Poisson counts per interval and the half-life estimated from the data by maximum likelihood. Decay chains are solved with a non-negative matrix exponential that stays exact from microseconds to billions of years: a hospital technetium-99m generator you can milk, ⁹⁰Sr/⁹⁰Y secular equilibrium, a custom parent and daughter, and the 14-step uranium-238 series reaching equilibrium on a chart of the nuclides. Radiocarbon dating counts a sample and a blank, giving an age with its Poisson uncertainty (or a minimum age), the conventional Libby age, and the reach of the counting setup.
- **Mechanical Engineering — Beam Bending, Shear & Stress**
  Exact Euler–Bernoulli solver (Macaulay brackets) for simply supported, cantilever and overhanging beams with I-beam, rectangle, box and pipe sections in steel, aluminium, titanium or glulam timber. Live stress field on the deflected beam, synchronized V(x), M(x) and w(x) diagrams, a cross-section inspector with σ = My/I and Jourawski τ = VQ/Ib profiles, von Mises (or timber bending/shear) safety factors, serviceability L/δ, a rolling load with its moment envelope, and the exact fundamental frequency.
- **Mechanical Engineering — Tensile Test: Stress–Strain, Yield & Necking**
  Virtual testing machine pulling low-carbon steel, Al 6061-T6, annealed copper, Ti-6Al-4V and alumina. A volume-conserving, elastic–viscoplastic 1D bar (Swift hardening) produces the upper/lower yield point and a propagating Lüders band, necking at the Considère load, Bridgman-corrected true stress, and cup-and-cone or brittle fracture. Includes 0.2 % offset yield, resilience and toughness areas, unload/reload work hardening, the gauge-length dependence of elongation, and multi-material overlays.
- **Mechanical Engineering — Coupled Oscillators, Resonance & Tuned Mass Dampers**
  Spring-coupled pendulum chains (2–8) solved by exact modal decomposition: draggable bobs, pure normal modes, beats with energy sloshing between pendulums, and constant modal energies. A crank-driven damped oscillator stepped with its exact transient + steady-state solution shows resonance curves, Q, phasors and the 0°→90°→180° phase flip, including a slow frequency sweep. Twin structures (tall building, footbridge, grandstand) under the same load compare a bare structure with one carrying a tuned mass damper, against analytic frequency-response curves and Den Hartog's optimal tuning.
- **Chemistry — Reaction Kinetics: Collisions, Barriers & Catalysts**
  Reactive hard-disk gas in real units (nm, ps, kJ/mol) where A + B → C + D only when the line-of-centres collision energy beats Eₐ. Exact energy and momentum bookkeeping for exo- and endothermic steps, heat-bath or insulated surroundings (thermal runaway), a catalysed pathway, an optional reverse reaction that settles at K = e^(−ΔH/RT), live collision-energy histogram vs e^(−E/RT), rate-law order tests (ln[A] and 1/[A]), and an Arrhenius plot built from measured rate constants against 2D collision theory.
- **Chemistry — Chemical Equilibrium & Le Chatelier**
  Ideal-gas equilibria with real thermodynamic data: N₂O₄ ⇌ 2NO₂ in a syringe and water bath (draggable plunger, Beer–Lambert colour) and the Haber–Bosch ammonia reactor (Gillespie–Beattie K(T), constant pressure, condenser, iron catalyst). Change volume, pressure, temperature and amounts, add inert gas at constant V or P, and watch Q relax to K, forward and reverse rates meet, and the equilibrium yield maps respond.
- **Relativity & Astrophysics — Special Relativity: Spacetime, Twin Paradox & Simultaneity**
  Interactive Minkowski spacetime laboratory covering the Twin Paradox (instantaneous and exact Rindler hyperbolic proper acceleration with periodic Doppler light-pulse exchange and simultaneity slices), the Barn & Pole paradox in switchable Barn vs. Pole rest frames, cosmic-ray atmospheric muon survival (time dilation vs. length contraction), and a draggable spacetime-interval & velocity-addition sandbox.
- **Relativity & Astrophysics — Black Hole Orbits, Photon Sphere & Gravitational Lensing**
  Exact Schwarzschild geodesic solver in proper time and affine parameter: massive rosette orbits with live effective potential `V_eff(r)`, ISCO cliff (`r = 3 r_s`), and Newtonian `1/r²` comparison twin; horizon plunge comparing finite astronaut proper time `r(τ)` against distant coordinate time freeze `r(t)` and Doppler/gravitational redshift; and null photon geodesics showing the `2.598 r_s` black hole shadow, photon-sphere windings, and an interactive Einstein-ring gravitational lensing sky.
- **Relativity & Astrophysics — Orbital Mechanics: Kepler Orbits, Transfers & Lagrange Points**
  Exact universal-variable two-body orbits that check all three of Kepler's laws (equal-area sectors, `T² = a³` against real planet data, escape at `√2·v_circ`), Hohmann transfers to Venus, Mars and Jupiter with real launch windows and Δv budgets, and the circular restricted three-body problem: zero-velocity curves, Trojan tadpoles vs. Routh's limit, horseshoe orbits, the L1 saddle and a Jupiter gravity assist that conserves the Jacobi constant.

## Local Development

```bash
npm install
npm run dev
npm test        # solver tests against closed-form and measured results
npm run test:e2e  # browser smoke test of every lab (first run: npx playwright install chromium)
```

## Deploying to GitHub Pages

This repository includes a ready-to-use GitHub Actions workflow at `.github/workflows/deploy.yml`:

1. Push this repository to GitHub (`main` branch).
2. In your GitHub repo, open **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **GitHub Actions**.
4. Every push to `main` runs the solver tests, then builds and publishes the site. Pull requests run the same tests and build as a check, plus a headless-Chromium smoke test that opens every lab.

## Adding a New Simulation

1. Create a self-contained folder under `src/simulations/<sim-id>/` with `physics.ts` (pure solver), `physics.test.ts` (checks against known results, run by `npm test`) and `index.tsx` (Canvas viewport wrapped in `<LabShell>`).
2. Register metadata, KaTeX equations, assumptions, and guided experiments in `src/simulations/registry.ts`, with `component: lab(() => import('./<sim-id>'), '<Name>Lab')` so the lab loads as its own chunk.
