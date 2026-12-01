import { lazy, type ComponentType } from 'react';
import type { SimulationEntry } from '../engine/types';

type LabComponent = ComponentType<{ meta: SimulationEntry }>;

/**
 * Code-split a lab: its solver, drawing code and UI download only when its page opens,
 * so the catalog page loads just the metadata below. `SimulationPage` supplies the
 * Suspense fallback and the error boundary for a chunk that fails to load (a failed load stays
 * cached for the tab's lifetime, so the boundary offers a page reload).
 */
function lab<K extends string>(
  load: () => Promise<Record<NoInfer<K>, LabComponent>>,
  exportName: K,
) {
  return lazy(() => load().then((module) => ({ default: module[exportName] })));
}

export const SIMULATIONS: SimulationEntry[] = [
  {
    id: 'double-pendulum',
    title: 'Double Pendulum & Deterministic Chaos',
    subtitle:
      'Lagrangian mechanics, exact energy conservation, and extreme sensitivity to initial conditions.',
    domain: 'classical',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 2',
    tags: ['Lagrangian', 'Chaos', 'RK4', 'Conservation'],
    equationPreview: '\\mathcal{L} = T(\\theta_i, \\dot{\\theta}_i) - V(\\theta_i)',
    summary:
      'Compare two nearly identical double pendulums separated by just 0.001 rad while tracking Kinetic, Potential, and Total Mechanical Energy in real time.',
    component: lab(() => import('./double-pendulum'), 'DoublePendulumLab'),
    theory: {
      overview:
        'A double pendulum consists of two rigid massless rods coupled at a frictionless pivot. While the equations of motion are completely deterministic and derived directly from the Euler–Lagrange equations, nonlinear coupling between the two angles produces chaotic trajectories whose separation grows exponentially with time (positive Lyapunov exponent).',
      equations: [
        {
          label: 'Lagrangian Formulation',
          latex:
            '\\mathcal{L} = \\frac{1}{2}(m_1+m_2)L_1^2\\dot{\\theta}_1^2 + \\frac{1}{2}m_2 L_2^2\\dot{\\theta}_2^2 + m_2 L_1 L_2 \\dot{\\theta}_1\\dot{\\theta}_2\\cos(\\theta_1-\\theta_2) - V',
          explanation:
            'Kinetic energy T includes both individual bob motion and the nonlinear cross-coupling term proportional to cos(θ₁ − θ₂).',
        },
        {
          label: 'Gravitational Potential Energy',
          latex: 'V(\\theta_1,\\theta_2) = (m_1+m_2)gL_1(1-\\cos\\theta_1) + m_2 g L_2(1-\\cos\\theta_2)',
          explanation:
            'Measured relative to the lowest stable equilibrium (θ₁ = θ₂ = 0). With zero damping, E = T + V remains strictly constant.',
        },
        {
          label: 'Lyapunov Divergence',
          latex: '|\\delta \\mathbf{x}(t)| \\approx |\\delta \\mathbf{x}(0)|\\,e^{\\lambda t}',
          explanation:
            'In the chaotic high-energy regime, two initial states separated by 0.001 rad diverge exponentially with Lyapunov exponent λ > 0.',
        },
        {
          label: 'Numerical Integration (RK4)',
          latex: '\\mathbf{y}_{n+1} = \\mathbf{y}_n + \\frac{\\Delta t}{6}(k_1 + 2k_2 + 2k_3 + k_4)',
          explanation:
            'Fourth-order Runge–Kutta with 6 substeps per frame achieves O(Δt⁴) accuracy, preserving total energy to high precision.',
        },
      ],
      assumptions: [
        'Rods are perfectly rigid and massless; bobs are treated as point masses.',
        'Pivot bearings are frictionless unless Viscous Damping is raised above 0.',
        'Motion is constrained to a single vertical 2D plane with uniform gravitational field g.',
      ],
      experiments: [
        {
          title: 'Low-Energy Regularity vs. High-Energy Chaos',
          prompt:
            'Set both initial angles small (θ₁ = 20°, θ₂ = 25°) and watch the Shadow Twin. Then raise them to θ₁ = 140°, θ₂ = 155°. Compare how fast they diverge.',
          takeaway:
            'At small angles, sin(θ) ≈ θ linearizes the system into two predictable normal modes—the twin never separates. At large angles, nonlinear coupling triggers deterministic chaos.',
        },
        {
          title: 'Verify Conservation of Energy',
          prompt:
            'Keep Viscous Damping at 0.00 and watch the dashed white Total Energy line while the pendulum flips wildly. Now raise damping to 0.15.',
          takeaway:
            'Despite chaotic motion, Total Energy E = T + V stays flat because gravity is conservative. Adding damping dissipates mechanical energy monotonically.',
        },
        {
          title: 'Mass Ratio & Whip Effect',
          prompt:
            'Make the upper mass heavy (m₁ = 4.0 kg) and the lower mass light (m₂ = 0.5 kg) with Velocity Vectors ON.',
          takeaway:
            'Momentum transfer from the massive upper bob whips the lighter lower bob into high-speed loops, transferring large kinetic energy surges into m₂.',
        },
      ],
    },
  },
  {
    id: 'entropy-diffusion',
    title: 'Entropy & The Arrow of Time',
    subtitle:
      'Many-body elastic gas chamber illustrating Boltzmann entropy, Maxwell–Boltzmann speeds, and microscopic reversibility.',
    domain: 'stat-mech',
    level: 'University',
    status: 'ready',
    phase: 'Phase 2',
    tags: ['Entropy', '2nd Law', 'Maxwell-Boltzmann', 'Many-Body'],
    equationPreview: 'S = k_B \\ln \\Omega \\;\\approx\\; -k_B N \\sum_i p_i \\ln p_i',
    summary:
      'Release compressed or thermally separated gas molecules, measure coarse-grained entropy S(t) live, and test Loschmidt’s paradox by reversing every particle velocity.',
    component: lab(() => import('./entropy-diffusion'), 'EntropyDiffusionLab'),
    theory: {
      overview:
        'Why does gas spontaneously expand to fill a room, yet never spontaneously compress back into one corner—even though Newtonian collisions are completely time-reversible? Statistical mechanics explains the Second Law probabilistically: equilibrium macrostates correspond to overwhelmingly more microscopic configurations (Ω) than ordered states.',
      equations: [
        {
          label: 'Boltzmann–Gibbs Entropy',
          latex: 'S = k_B \\ln \\Omega \\qquad \\text{and} \\qquad S_{\\text{grid}} = -k_B \\sum_{i=1}^{M} p_i \\ln p_i',
          explanation:
            'We partition the chamber into an 8×4 coarse-grained grid and compute spatial occupation probabilities pᵢ. Uniform equilibrium maximizes S = k_B ln(32).',
        },
        {
          label: '2D Maxwell–Boltzmann Speed Distribution',
          latex: 'f(v) = \\frac{m v}{k_B T}\\exp\\!\\left(-\\frac{m v^2}{2 k_B T}\\right)',
          explanation:
            'Elastic collisions redistribute kinetic energy until speeds settle onto the Rayleigh-shaped 2D Maxwell–Boltzmann curve shown in white.',
        },
        {
          label: 'Equipartition in 2D',
          latex: '\\langle E_k \\rangle = \\frac{1}{2} m \\langle v^2 \\rangle = k_B T',
          explanation:
            'With 2 translational degrees of freedom, mean kinetic energy per particle directly defines the chamber temperature T.',
        },
        {
          label: 'Statistical Fluctuations',
          latex: '\\frac{\\sigma_{N_A}}{N} \\propto \\frac{1}{\\sqrt{N}}',
          explanation:
            'Small particle counts exhibit visible random dips in entropy; as N approaches macroscopic scale (~10²³), spontaneous reversals become impossibly rare.',
        },
      ],
      assumptions: [
        'Particles are modeled as 2D elastic hard disks of equal mass with zero intermolecular attraction (ideal hard-sphere gas).',
        'Pairwise collisions are resolved via an O(N) uniform spatial hash grid; wall collisions conserve kinetic energy exactly.',
        'Coarse-grained entropy uses spatial (and species) cell occupancy rather than full 4N-dimensional phase-space volume.',
      ],
      experiments: [
        {
          title: 'Loschmidt’s Time-Reversal Paradox',
          prompt:
            'Start in Free Expansion, click Remove Partition, wait ~1.5 seconds as particles spill right, then click "Reverse v → −v". Watch both the chamber and the green Entropy curve.',
          takeaway:
            'Because collisions are microscopically reversible, particles briefly retrace their paths and entropy actually drops! Shortly afterward, tiny floating-point errors amplify exponentially and entropy climbs back to equilibrium.',
        },
        {
          title: 'Thermal Equilibration',
          prompt:
            'Switch to "Thermal Equilibrium (Hot A / Cold B)" and remove the partition. Watch Temp A and Temp B readouts plus the Speed Histogram.',
          takeaway:
            'Fast (hot) molecules collide with slow (cold) molecules, transferring kinetic energy until both chambers share one temperature and the bimodal speed histogram merges into a single Maxwell–Boltzmann curve.',
        },
        {
          title: 'Why Macroscopic Entropy Looks Monotonic',
          prompt:
            'Compare the entropy graph noise at N = 60 particles vs. N = 480 particles after equilibrium.',
          takeaway:
            'Relative fluctuations scale as 1/√N. At N = 60, noticeable dips occur frequently; at N = 480 the curve is much smoother—hinting why at N ~ 10²³ the Second Law appears absolute.',
        },
      ],
    },
  },
  {
    id: 'heat-engine',
    title: 'Thermodynamic Heat Engines (Carnot & Otto)',
    subtitle:
      'Animated piston cylinder synchronized in real time with its P–V diagram, enclosed net work, and thermal efficiency.',
    domain: 'thermodynamics',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 2',
    tags: ['Carnot', 'Otto Cycle', 'P-V Diagram', 'Efficiency'],
    equationPreview: '\\eta_{\\text{Carnot}} = 1 - \\frac{T_C}{T_H}, \\quad W = \\oint P\\,dV',
    summary:
      'Inspect how heat absorption, adiabatic expansion, and heat rejection trace closed loops on a P–V diagram—and why no engine can exceed Carnot efficiency.',
    component: lab(() => import('./heat-engine'), 'HeatEngineLab'),
    theory: {
      overview:
        'A cyclic heat engine absorbs heat Q_H from a hot source, converts part of it into mechanical work W, and must reject the remainder Q_C to a cold sink. On a Pressure–Volume (P–V) diagram, the shaded area enclosed by the clockwise cycle equals the exact net work output per cycle.',
      equations: [
        {
          label: 'First Law & Net Work',
          latex: 'W_{\\text{net}} = \\oint P\\,dV = Q_H - Q_C',
          explanation:
            'Over one complete cycle ΔU = 0, so every Joule of net work produced equals the difference between heat absorbed and heat rejected.',
        },
        {
          label: 'Carnot Efficiency Limit',
          latex: '\\eta_{\\text{Carnot}} = 1 - \\frac{T_C}{T_H}',
          explanation:
            'For any reversible engine operating between reservoirs T_H and T_C, efficiency depends solely on absolute Kelvin temperatures—never on the working gas.',
        },
        {
          label: 'Ideal Otto Cycle Efficiency',
          latex: '\\eta_{\\text{Otto}} = 1 - \\frac{1}{r^{\\gamma - 1}}, \\quad r = \\frac{V_{\\max}}{V_{\\min}}',
          explanation:
            'Models a 4-stroke spark-ignition engine. Efficiency improves with higher compression ratio r and higher heat-capacity ratio γ.',
        },
        {
          label: 'Adiabatic Relation',
          latex: 'P V^{\\gamma} = \\text{const}, \\qquad T V^{\\gamma - 1} = \\text{const}',
          explanation:
            'During insulated strokes (Q = 0), pressure drops steeper than an isotherm because expanding gas cools as it does work.',
        },
      ],
      assumptions: [
        'Working fluid is 1.0 mol of an ideal gas obeying PV = nRT with constant heat capacity ratio γ.',
        'All strokes are modeled as quasi-static and internally reversible (zero piston friction, zero heat leakage through cylinder walls).',
        'Otto ignition and exhaust are idealized as instantaneous constant-volume (isochoric) heat transfers.',
      ],
      experiments: [
        {
          title: 'Why Carnot Efficiency Ignores γ',
          prompt:
            'Select Carnot Cycle, note Thermal Efficiency η, then toggle Working Gas between Monatomic (5/3), Diatomic (7/5), and Polyatomic (4/3).',
          takeaway:
            'The shape of the P–V loop changes dramatically, yet η stays locked to 1 − T_C/T_H. Carnot efficiency is universal across all reversible substances.',
        },
        {
          title: 'Why Engines Use High Compression Ratios',
          prompt:
            'Switch to Otto Cycle and drag Compression Ratio r from 3.0:1 up to 8.5:1 while watching Efficiency η and the Carnot Limit.',
          takeaway:
            'Higher compression boosts Otto efficiency steeply (η = 1 − r^(1−γ)), closing part of the gap toward the Carnot ceiling—though real engines are limited by fuel knock.',
        },
        {
          title: 'Maximizing Work vs. Maximizing Efficiency',
          prompt:
            'In Carnot mode, raise T_H toward 1400 K and lower T_C toward 220 K. Observe how the enclosed green shaded area W grows.',
          takeaway:
            'Widening the temperature gap increases both efficiency and the area enclosed between the hot and cold isotherms, extracting more mechanical work per cycle.',
        },
      ],
    },
  },
  {
    id: 'wind-tunnel',
    title: '2D Wind Tunnel & Vortex Shedding',
    subtitle:
      'Lattice Boltzmann (D2Q9) fluid solver visualizing Kármán vortex streets, pressure fields, drag C_D, and airfoil lift C_L.',
    domain: 'fluids',
    level: 'University',
    status: 'ready',
    phase: 'Phase 3',
    tags: ['Fluid Dynamics', 'LBM', 'Aerodynamics', 'Reynolds Number'],
    equationPreview: '\\text{Re} = \\frac{u_0 L}{\\nu}, \\quad F_D = \\frac{1}{2}\\rho u_0^2 C_D A',
    summary:
      'Test cylinders, NACA airfoils, teardrops, flat plates, or hand-drawn shapes in a live 2D fluid tunnel. Toggle vorticity, velocity, pressure, and smoke streamlines.',
    component: lab(() => import('./wind-tunnel'), 'WindTunnelLab'),
    theory: {
      overview:
        'Instead of solving the Navier–Stokes partial differential equations directly, this wind tunnel uses the Lattice Boltzmann Method (D2Q9): a discrete mesoscopic gas of particle distributions streaming and colliding on a 2D grid. In the low-Mach limit, Chapman–Enskog expansion proves it recovers the incompressible Navier–Stokes equations—naturally capturing boundary layers, pressure drag, airfoil lift, and Kármán vortex shedding.',
      equations: [
        {
          label: 'Reynolds Number',
          latex: '\\text{Re} = \\frac{u_0 L}{\\nu}',
          explanation:
            'Ratio of inertial forces to viscous forces. Above Re ≈ 47 for a cylinder, steady twin wake eddies destabilize into an alternating Kármán vortex street.',
        },
        {
          label: 'BGK Lattice Boltzmann Evolution',
          latex: 'f_i(\\mathbf{x}+\\mathbf{c}_i, t+1) = f_i(\\mathbf{x}, t) - \\frac{1}{\\tau}\\Big(f_i - f_i^{\\text{eq}}(\\rho, \\mathbf{u})\\Big)',
          explanation:
            'Each timestep alternates local relaxation toward Maxwellian equilibrium f_i^eq (with relaxation time τ = 3ν + 0.5) and neighbor streaming along 9 lattice vectors.',
        },
        {
          label: 'Aerodynamic Drag & Lift Coefficients',
          latex: 'C_D = \\frac{F_D}{\\frac{1}{2}\\rho u_0^2 H}, \\qquad C_L = \\frac{F_L}{\\frac{1}{2}\\rho u_0^2 c}',
          explanation:
            'Forces F_D and F_L are computed directly from exact momentum exchange (2 f_i c_i) at every solid bounce-back wall link.',
        },
        {
          label: 'Vorticity (Fluid Curl)',
          latex: '\\omega_z = (\\nabla \\times \\mathbf{u})_z = \\frac{\\partial u_y}{\\partial x} - \\frac{\\partial u_x}{\\partial y}',
          explanation:
            'Measures local rotational spin of fluid elements. Alternating positive (amber) and negative (cyan) vortices shed off bluff bodies induce oscillating lift forces.',
        },
      ],
      assumptions: [
        '2D incompressible isothermal fluid solved on a 220×96 D2Q9 lattice with single-relaxation-time BGK collision.',
        'Valid in the low-Mach regime (u₀ ≤ 0.135 lattice units, Ma < 0.24) where density variations represent acoustic pressure p = ρ / 3.',
        'Obstacle walls use half-way no-slip bounce-back; top and bottom tunnel boundaries enforce free-stream velocity u₀.',
      ],
      experiments: [
        {
          title: 'Laminar Flow vs. Kármán Vortex Street',
          prompt:
            'Select Cylinder in Vorticity mode. Raise Kinematic Viscosity ν to 0.065 (Re < 45), then slowly lower ν down to 0.010 (Re > 200). Watch both the wake and the green C_L curve.',
          takeaway:
            'Below Re ≈ 47, viscous damping keeps the wake symmetric and C_L stays flat at 0. Above critical Re, vortices shed alternately top and bottom, driving a clean sinusoidal lift oscillation!',
        },
        {
          title: 'Bluff Body vs. Streamlined Drag',
          prompt:
            'Compare Drag Coefficient C_D across Flat Plate, Cylinder, and Teardrop (all share nearly the same frontal height). Switch to Pressure view to see why.',
          takeaway:
            'Flat plates and cylinders create huge low-pressure suction wakes behind them (pressure drag). A streamlined teardrop allows flow to reattach smoothly, slashing C_D dramatically.',
        },
        {
          title: 'Airfoil Lift & Aerodynamic Stall',
          prompt:
            'Select Airfoil, switch between Velocity and Pressure views, and raise Angle of Attack α from 0° → 12° → 28° while watching C_L and L/D.',
          takeaway:
            'At moderate angles (8°–15°), air accelerates over the upper surface creating low pressure suction (high C_L, strong L/D). Near 25°+, flow separates off the upper wing into violent vortices—aerodynamic stall!',
        },
      ],
    },
  },
  {
    id: 'projectile-drag',
    title: 'Projectile Motion & Quadratic Air Drag',
    subtitle:
      'Compare vacuum parabolas against velocity-squared aerodynamic drag, wind vectors, and terminal velocity.',
    domain: 'classical',
    level: 'High School',
    status: 'ready',
    phase: 'Phase 4',
    tags: ['Kinematics', 'Air Drag', 'Terminal Velocity', 'RK4'],
    equationPreview: 'm\\frac{d\\mathbf{v}}{dt} = m\\mathbf{g} - \\frac{1}{2}\\rho C_D A |\\mathbf{v}_{\\text{rel}}|\\mathbf{v}_{\\text{rel}}',
    summary:
      'Launch simultaneous vacuum and drag-affected projectiles with headwind/tailwind control, angle sweep curves, and live speed decay toward terminal velocity.',
    component: lab(() => import('./projectile-drag'), 'ProjectileDragLab'),
    theory: {
      overview:
        'Introductory textbooks assume zero air resistance, yielding symmetric parabolas whose maximum range occurs at 45°. Real high-speed projectiles experience quadratic aerodynamic drag proportional to v², breaking trajectory symmetry, causing steep final descents, and shifting the optimal launch angle below 45°.',
      equations: [
        {
          label: 'Equation of Motion with Quadratic Drag',
          latex: 'm\\frac{d\\mathbf{v}}{dt} = m\\mathbf{g} - \\frac{1}{2}\\rho C_D A |\\mathbf{v} - \\mathbf{v}_w|(\\mathbf{v} - \\mathbf{v}_w)',
          explanation:
            'Drag acts strictly opposite the velocity relative to the moving air mass (v_rel = v − v_wind) and couples x and y motion nonlinearly.',
        },
        {
          label: 'Terminal Velocity',
          latex: 'v_t = \\sqrt{\\frac{2 m g}{\\rho C_D A}}',
          explanation:
            'The speed at which upward drag balances gravity. Lighter or larger-area objects (like a ping-pong ball) have low v_t and experience huge drag distortion.',
        },
        {
          label: 'Vacuum Reference Range (y₀ = 0)',
          latex: 'R_{\\text{vac}} = \\frac{v_0^2 \\sin(2\\theta)}{g}',
          explanation:
            'Without drag, horizontal velocity stays constant and range peaks cleanly at θ = 45° regardless of projectile mass.',
        },
        {
          label: 'Drag-to-Weight Ratio',
          latex: '\\frac{F_D(v_0)}{mg} = \\left(\\frac{v_0}{v_t}\\right)^2',
          explanation:
            'When launch speed v₀ exceeds v_t, aerodynamic drag initially overwhelms gravity—causing rapid early deceleration and sharp range loss.',
        },
      ],
      assumptions: [
        'Solved numerically via 4th-order Runge–Kutta (RK4) with exact linear interpolation for ground impact.',
        'Drag coefficient C_D is held constant across speed (neglecting the transonic drag rise and drag crisis at high Re).',
        'Spin-induced Magnus lift force and Earth curvature / Coriolis effects are omitted.',
      ],
      experiments: [
        {
          title: 'Why 45° Is No Longer Optimal',
          prompt:
            'Select Ping-Pong Ball at v₀ = 42 m/s, turn ON Angle Sweep, and read the Optimal Angle metric card.',
          takeaway:
            'Air drag punishes long flight times because horizontal speed bleeds away continuously. Launching flatter (~25°–35°) reaches farther before velocity decays.',
        },
        {
          title: 'Mass Independence vs. Mass Dominance',
          prompt:
            'Switch between Iron Sphere and Ping-Pong Ball while setting Air Density ρ = 0.000, then restore sea-level air (ρ = 1.225).',
          takeaway:
            'In vacuum, mass cancels out completely (Galileo’s equivalence). In air, heavier spheres carry far more momentum per unit cross-sectional area, losing a tiny fraction of range compared to a ping-pong ball.',
        },
        {
          title: 'Headwind Asymmetric Braking',
          prompt:
            'Select Baseball and set Wind Speed to −20 m/s (strong headwind) vs. +20 m/s (tailwind). Watch the red F_D vector and range.',
          takeaway:
            'Because drag scales with relative speed squared (v − v_w)², a headwind increases drag far more strongly than an equal tailwind reduces it!',
        },
      ],
    },
  },
  {
    id: 'newtons-laws',
    title: "Newton's Laws: Forces, Friction & Free-Body Diagrams",
    subtitle:
      'Watch free-body diagrams update live on ramps, tables, pulleys, and an Atwood machine. Static friction adjusts, breaks away, and hands off to kinetic friction.',
    domain: 'classical',
    level: 'High School',
    status: 'ready',
    phase: 'Phase 5',
    tags: ["Newton's Laws", 'Free-Body Diagrams', 'Friction', 'Atwood Machine'],
    equationPreview: '\\sum \\mathbf{F} = m\\mathbf{a}',
    summary:
      'Push, tilt, and pull blocks while a live free-body diagram and a ΣF = ma ledger show every force, including the static-to-kinetic friction drop and the 3rd-law pairs.',
    component: lab(() => import('./newtons-laws'), 'NewtonsLawsLab'),
    theory: {
      overview:
        "Newton's first law says an object keeps its velocity unless a net force acts. The second law says the net force sets the acceleration (ΣF = ma), not the velocity. The third law says forces come in equal and opposite pairs acting on different bodies. A free-body diagram is the bookkeeping tool that connects them: isolate one body, draw every force on it, sum the components along the direction of motion, and divide by mass. Friction is the subtle case. Static friction is not a fixed number; it grows to exactly cancel whatever is trying to move the block, up to a ceiling of μ_s N. Past that ceiling the block breaks free and the weaker kinetic friction μ_k N takes over.",
      equations: [
        {
          label: "Newton's Second Law Along the Track",
          latex:
            '(m_1 + m_2)\\,a = F_{\\text{app}} + m_2 g - m_1 g\\sin\\theta + f',
          explanation:
            'Positive is up-slope, toward the pulley. The rope tension is internal to the block-plus-hanging-mass system, so it cancels. On m₁ alone the ledger reads F + T − m₁g sin θ + f = m₁a.',
        },
        {
          label: 'Normal Force & Coulomb Friction',
          latex:
            'N = m_1 g\\cos\\theta, \\qquad |f_s| \\le \\mu_s N, \\qquad f_k = \\mu_k N',
          explanation:
            'Static friction takes any value up to μ_s N that keeps the block at rest. Once sliding, friction has the fixed magnitude μ_k N and opposes the velocity. Usually μ_k < μ_s.',
        },
        {
          label: 'Angle of Repose',
          latex: '\\tan\\theta_c = \\mu_s',
          explanation:
            'With no push and no rope, the block slips when m g sin θ exceeds μ_s m g cos θ. Mass and gravity cancel, so a brick and a pebble on the same surface slip at the same angle, on Earth or on the Moon.',
        },
        {
          label: 'Atwood Machine',
          latex:
            'a = \\frac{m_2 - m_1}{m_1 + m_2}\\,g, \\qquad T = \\frac{2 m_1 m_2}{m_1 + m_2}\\,g',
          explanation:
            'Only the weight difference drives the motion, but both masses must be accelerated. Nearly equal masses therefore "dilute" gravity, which let George Atwood (1784) time a slowed-down free fall.',
        },
      ],
      assumptions: [
        'Forces are constant between events, so motion is integrated with exact constant-acceleration kinematics. Events (velocity passing through zero, which triggers the stick/slip test, and the ends of the track) are located analytically, so there is no time-step error.',
        'Coulomb friction model with constant μ_s and μ_k (μ_k is capped at μ_s). No velocity dependence, stick-slip vibration, or air drag.',
        'Rigid blocks that slide without tipping or rolling. The applied push acts parallel to the surface, so it does not change N.',
        'Massless, inextensible rope parallel to the incline, over a massless, frictionless pulley, so the tension is the same on both sides.',
        'The ends of the track are perfectly inelastic stops: the block stops dead and the stop supplies whatever force is needed to hold it there.',
      ],
      experiments: [
        {
          title: "Newton's First Law on Ice",
          prompt:
            'Choose "Push on Table", set μ_s = μ_k = 0, and press Nudge → Right. Watch the motion plot. Then raise μ_s and μ_k to 0.10, press Reset, and nudge again.',
          takeaway:
            'With ΣF = 0 the velocity line stays perfectly flat, so the block coasts without any force. Friction is the hidden force that makes everyday objects slow down. That is why it took Galileo and Newton to see that motion itself needs no cause; only changes in motion do.',
        },
        {
          title: 'The Static-Friction Cliff',
          prompt:
            'Choose "Push on Table" (μ_s = 0.50, μ_k = 0.30, m₁ = 5 kg) and click Ramp Push. Watch the Friction f and Applied F traces in the force plot.',
          takeaway:
            'Friction rises in lockstep with the push, keeping ΣF = 0 (it is still static), until it hits μ_s N = 24.5 N. At that instant it drops to μ_k N = 14.7 N, the net force jumps, and the block lurches forward. This sudden release is the same stick-slip behavior behind squeaky doors, violin strings, and earthquakes.',
        },
        {
          title: 'Atwood Machine: Diluting Gravity',
          prompt:
            'Choose "Atwood Machine" (m₁ = 2.0 kg, m₂ = 2.2 kg). Read the acceleration and tension, then turn on 3rd-Law Pairs. Finally set m₂ = 10 kg.',
          takeaway:
            'a ≈ 0.47 m/s², only about 5% of g, because a 2 N weight difference has to accelerate 4.2 kg. T sits between m₁g and m₂g and is identical on both sides of the massless rope. As m₂ grows, a approaches g and T approaches 2m₁g, never more.',
        },
      ],
    },
  },
  {
    id: 'heat-conduction',
    title: '2D Heat Equation & Thermal Diffusion',
    subtitle:
      'Interactive PDE sandbox solving Fourier’s Law across copper, steel, glass, and custom insulated geometries.',
    domain: 'thermodynamics',
    level: 'University',
    status: 'ready',
    phase: 'Phase 4',
    tags: ['PDE', 'Fourier Law', 'Diffusion', 'Heat Flux'],
    equationPreview: '\\frac{\\partial T}{\\partial t} = \\alpha \\nabla^2 T, \\quad \\mathbf{q} = -k \\nabla T',
    summary:
      'Paint 100°C heat sources, 0°C sinks, thermal insulators, and copper conduits on a 2D plate while inspecting live Fourier heat flux vectors and thermal relaxation.',
    component: lab(() => import('./heat-conduction'), 'HeatConductionLab'),
    theory: {
      overview:
        'Heat conduction in solids obeys Fourier’s Law: thermal energy flows down temperature gradients from hot to cold. Combining Fourier’s Law with energy conservation yields the parabolic 2D Heat Equation, which smooths sharp temperature peaks exponentially fast until the plate reaches steady state (∇²T = 0) or uniform equilibrium.',
      equations: [
        {
          label: '2D Heat Diffusion PDE',
          latex: '\\frac{\\partial T}{\\partial t} = \\alpha\\left(\\frac{\\partial^2 T}{\\partial x^2} + \\frac{\\partial^2 T}{\\partial y^2}\\right), \\quad \\alpha = \\frac{k}{\\rho c_p}',
          explanation:
            'Thermal diffusivity α governs how quickly temperature fronts propagate. Copper diffuses heat roughly 10× faster than glass.',
        },
        {
          label: 'Fourier’s Law of Heat Flux',
          latex: '\\mathbf{q} = -k\\,\\nabla T',
          explanation:
            'The white vector arrows show local heat flux q pointing strictly perpendicular to isotherms, from high T to low T.',
        },
        {
          label: 'Steady-State Laplace Equation',
          latex: '\\nabla^2 T = 0',
          explanation:
            'When fixed hot/cold sources remain clamped long enough, ∂T/∂t → 0 and the temperature field settles into a harmonic solution.',
        },
        {
          label: 'Explicit 2D Stability (CFL Condition)',
          latex: '\\frac{\\alpha\\,\\Delta t}{\\Delta x^2} \\le \\frac{1}{4}',
          explanation:
            'Our conservative finite-volume scheme uses harmonic interface averaging across dissimilar materials and stays strictly inside the 2D CFL bound.',
        },
      ],
      assumptions: [
        'Solved on a 136×84 2D grid with adiabatic (zero-flux, ∂T/∂n = 0) outer edges and painted insulator walls.',
        'Radiative (T⁴) and convective surface cooling to surrounding air are neglected—purely conductive 2D transfer.',
        'Material diffusivity ratios are scaled for real-time visual clarity while preserving exact Copper > Steel > Glass ordering.',
      ],
      experiments: [
        {
          title: 'The Great Material Conductance Race',
          prompt:
            'Select the "Material Race" preset and hover your cursor over Copper, Steel, and Glass bars at the same horizontal distance from the 100°C left bar.',
          takeaway:
            'Because thermal penetration depth scales as L ~ √(αt), heat races across the Copper bar while barely creeping into Glass.',
        },
        {
          title: 'Thermal Short-Circuiting with Copper',
          prompt:
            'In "Dipole + Baffle", switch brush to Copper Path and bridge a narrow copper strip through the central gap between the hot and cold sides.',
          takeaway:
            'Heat flux arrows immediately funnel into the low-resistance copper bridge—exactly how CPU heat pipes steer thermal energy away from hot silicon.',
        },
        {
          title: 'Isolated Equilibration (Second Law)',
          prompt:
            'Load "Gaussian Pulse" (no fixed sources or sinks) and watch Mean Plate Temp vs. Max − Min Gradient ΔT on the live plot.',
          takeaway:
            'With adiabatic boundaries, total thermal energy (Mean Temp) stays strictly conserved while ΔT decays monotonically toward zero—a PDE portrait of entropy maximization.',
        },
      ],
    },
  },
  {
    id: 'wave-interference',
    title: 'Wave Interference & Double-Slit Optics',
    subtitle:
      '2D FDTD wave tank demonstrating Young’s double-slit fringes, diffraction, phase shifting, and Snell’s Law refraction.',
    domain: 'waves',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 4',
    tags: ['FDTD', 'Double Slit', 'Diffraction', 'Snell Law'],
    equationPreview: '\\frac{\\partial^2 u}{\\partial t^2} = c^2 \\nabla^2 u, \\quad d\\sin\\theta = m\\lambda',
    summary:
      'Drive coherent waves through single or double slits and dielectric glass interfaces, watching constructive and destructive interference fringes build live on an optical detector screen.',
    component: lab(() => import('./wave-interference'), 'WaveInterferenceLab'),
    theory: {
      overview:
        'Linear waves obey the Superposition Principle: wherever crests from two paths meet in phase, amplitudes add constructively; where a crest meets a trough (path difference of λ/2), they cancel into silent nodal lines. Solving the 2D wave equation directly reveals Young’s double-slit fringes, single-slit diffraction envelopes, and wavefront bending across refractive media.',
      equations: [
        {
          label: '2D Scalar Wave Equation',
          latex: '\\frac{\\partial^2 u}{\\partial t^2} = c(x,y)^2 \\left(\\frac{\\partial^2 u}{\\partial x^2} + \\frac{\\partial^2 u}{\\partial y^2}\\right)',
          explanation:
            'Integrated via 2nd-order Finite-Difference Time-Domain (FDTD) with spatially varying speed c(x,y) = c₀ / n(x,y).',
        },
        {
          label: 'Double-Slit Constructive Interference',
          latex: 'd\\sin\\theta = m\\lambda \\qquad \\Longrightarrow \\qquad \\Delta y \\approx \\frac{\\lambda L}{d}',
          explanation:
            'Bright maxima appear on the right detector screen whenever the path-length difference between the two slits is an integer multiple m of wavelength λ.',
        },
        {
          label: 'Single-Slit Diffraction Minima',
          latex: 'a\\sin\\theta = m\\lambda \\quad (m = \\pm 1, \\pm 2, \\dots)',
          explanation:
            'Narrowing aperture width a increases angular spreading—waves bend dramatically around obstacles comparable to their wavelength λ.',
        },
        {
          label: 'Snell’s Law of Refraction',
          latex: 'n_1 \\sin\\theta_1 = n_2 \\sin\\theta_2, \\qquad \\lambda_2 = \\frac{\\lambda_1}{n_2 / n_1}',
          explanation:
            'Entering a higher-index medium slows the wave while keeping frequency f constant, compressing wavelength λ and bending the wavefront toward the normal.',
        },
      ],
      assumptions: [
        '2D scalar wave field on a 180×112 grid with an isotropic 9-point Laplacian (no preferred grid direction) and Courant number cΔt/Δx = 0.46, below its √3/2 stability limit.',
        'Open edges: a 12-cell graded damping layer ending in a Mur absorbing boundary keeps reflections to a few percent, so the tank behaves like open water rather than a closed room.',
        'Numerical dispersion: at about 8 cells per wavelength the grid carries λ about 2 % shorter than c/f (the telemetry shows the grid value), and in the slow glass (about 5 cells per wavelength) the effective index is about 4 % above the slider value.',
        'Detector screen plots time-averaged wave energy I(y) ∝ ⟨u²⟩ along the right sensor column.',
      ],
      experiments: [
        {
          title: 'Inverse Scaling of Fringe Spacing (Δy ∝ λ/d)',
          prompt:
            'In Double Slit mode, increase Slit Separation d from 14 to 40 cells and watch the pink Screen I(y) intensity curve on the right.',
          takeaway:
            'Moving the slits farther apart packs interference fringes closer together! Increasing Wave Frequency (shorter λ) similarly tightens the fringe spacing.',
        },
        {
          title: 'Phase Inversion (180° Destructive Center)',
          prompt:
            'Switch to "Two Point Sources" and slide Source Phase Offset Δφ from 0° to 180°.',
          takeaway:
            'At Δφ = 0°, equidistant points along the centerline interfere constructively (bright central peak). At 180°, the two sources cancel along the centerline, creating a permanent dark nodal line!',
        },
        {
          title: 'Visualizing Snell’s Law & Wavelength Compression',
          prompt:
            'Select "Snell’s Refraction" and sweep Medium Refractive Index n₂ from 1.00 up to 2.20.',
          takeaway:
            'Watch the wavefronts slow down, compress closer together (shorter λ), and pivot toward the interface normal—plus notice the faint partial reflection bouncing back into air!',
        },
      ],
    },
  },
  {
    id: 'charged-particles',
    title: 'Charged Particles in E & B Fields',
    subtitle:
      'Steer protons and ions with the Lorentz force: cyclotron orbits, E × B drift, a velocity selector, and a mass spectrometer that separates the isotopes of neon.',
    domain: 'electromagnetism',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 5',
    tags: ['Lorentz Force', 'Cyclotron Motion', 'E × B Drift', 'Mass Spectrometry', 'Boris Pusher'],
    equationPreview: '\\mathbf{F} = q\\left(\\mathbf{E} + \\mathbf{v} \\times \\mathbf{B}\\right)',
    summary:
      'Launch real particles (protons, alphas, H⁻ ions) at ~100 km/s through millitesla fields, then weigh neon isotopes the way J.J. Thomson did in 1913.',
    component: lab(() => import('./charged-particles'), 'ChargedParticlesLab'),
    theory: {
      overview:
        'Every electromagnetic effect on a charge is summarized by the Lorentz force. The electric part qE pushes along the field and changes the particle’s speed. The magnetic part qv × B is always perpendicular to the velocity, so it bends the path but never does work. In a uniform magnetic field this produces a circular orbit whose period does not depend on speed. Adding a perpendicular electric field makes the orbit drift sideways at E/B for every particle, whatever its charge or mass. Combining the two effects gives two classic instruments: a velocity selector that passes only one speed, and a mass spectrometer that sorts ions by mass.',
      equations: [
        {
          label: 'Lorentz Force Law',
          latex: 'm\\frac{d\\mathbf{v}}{dt} = q\\left(\\mathbf{E} + \\mathbf{v} \\times \\mathbf{B}\\right)',
          explanation:
            'Because v × B is perpendicular to v, the magnetic force does zero work (F·v = 0). Only the electric field can change a particle’s kinetic energy.',
        },
        {
          label: 'Cyclotron Radius & Period',
          latex: 'r_L = \\frac{m v_\\perp}{|q| B}, \\qquad T = \\frac{2\\pi m}{|q| B}',
          explanation:
            'Faster particles move on bigger circles but take exactly the same time per lap. That speed independence is why Lawrence’s cyclotron (1932) can use a fixed-frequency accelerating voltage.',
        },
        {
          label: 'E × B Drift',
          latex: '\\mathbf{v}_d = \\frac{\\mathbf{E} \\times \\mathbf{B}}{B^2}',
          explanation:
            'q and m cancel, so every particle drifts at the same velocity, perpendicular to both fields. Positive and negative charges loop in opposite senses but drift the same way.',
        },
        {
          label: 'Velocity Selector + Mass Spectrometer',
          latex: 'v = \\frac{E}{B_1}, \\qquad m = \\frac{q B_2 D}{2v} = \\frac{q B_1 B_2 D}{2E}',
          explanation:
            'Crossed fields pass only ions whose electric and magnetic forces cancel. A second field B₂ bends those ions on semicircles of diameter D = 2r ∝ m, so the landing position reveals the mass.',
        },
      ],
      assumptions: [
        'Solved with the Boris pusher (half electric kick, exact magnetic rotation, half electric kick). In a pure magnetic field speed is conserved to machine precision. In combined fields KE + qφ stays bounded instead of drifting.',
        'Non-relativistic: at ~100 km/s, v/c ≈ 3 × 10⁻⁴ and the relativistic correction to the mass is below 10⁻⁷.',
        'Uniform fields with sharp edges (no fringe fields at the ends of plates or magnets). Real instruments need edge corrections.',
        'Single particles in vacuum: no collisions with gas, no space charge (ion–ion repulsion), and no radiation from the accelerating charge.',
        'Motion stays in the plane perpendicular to B (no velocity component along B, so no helical motion). Simulated time runs 10⁶ times slower than real time: 1 µs per second at 1x.',
      ],
      experiments: [
        {
          title: 'The Speed-Independent Period',
          prompt:
            'Choose "Cyclotron Orbit" and read the radius and period. Raise Launch Speed from 100 to 150 km/s. Then set it back to 100, switch to Alpha α²⁺ (its orbit no longer fits), and double B to 40 mT.',
          takeaway:
            'At 150 km/s the radius grows 1.5× but the measured period stays at 3.28 µs: a bigger circle at a proportionally higher speed takes the same time. An alpha has twice the charge and four times the mass of a proton, so its m/q is twice as large. At double the field it retraces the proton’s circle with almost exactly the same period, because only m/q matters.',
        },
        {
          title: 'A Drift That Ignores Charge',
          prompt:
            'Choose "E × B Drift" and turn on Opposite-Charge Twin. Watch the force vectors on the proton. Then set Launch Speed to 50 km/s (= E/B).',
          takeaway:
            'The twins loop in opposite directions, one above and one below, yet they drift the same way at E/B = 50 km/s, since flipping q flips both forces. At v₀ = E/B the electric and magnetic forces cancel exactly and the particle flies straight. That is the velocity selector in a nutshell.',
        },
        {
          title: 'Weighing Neon Like J.J. Thomson',
          prompt:
            'Choose "Mass Spectrometer" and let the detector collect ions for 20–30 s (2x speed helps). Then change B₂ from 300 to 400 mT.',
          takeaway:
            'Natural neon splits into two clear peaks at 20 u and 22 u in a ~10:1 ratio, plus a faint Ne-21 trace. Thomson’s 1913 version of this experiment was the first evidence that a stable element can have isotopes. Raising B₂ shrinks every orbit, yet the calibrated masses stay put, because the measurement depends only on q, B₂, D and v.',
        },
      ],
    },
  },
  {
    id: 'quantum-tunneling',
    title: 'Quantum Tunneling & Wave Packets',
    subtitle:
      'Fire an electron wave packet at nanometre barriers and watch part of it pass through a region a classical particle could never enter.',
    domain: 'quantum',
    level: 'University',
    status: 'ready',
    phase: 'Phase 6',
    tags: ['Schrödinger Equation', 'Tunneling', 'Wave Packets', 'Resonant Tunneling', 'Crank–Nicolson'],
    equationPreview: 'i\\hbar\\frac{\\partial \\psi}{\\partial t} = -\\frac{\\hbar^2}{2m}\\frac{\\partial^2 \\psi}{\\partial x^2} + V\\psi',
    summary:
      'Solve the time-dependent Schrödinger equation live for a real electron: packet spreading, tunneling through barriers, reflection above them, and resonant tunneling through two barriers.',
    component: lab(() => import('./quantum-tunneling'), 'QuantumTunnelingLab'),
    theory: {
      overview:
        'In quantum mechanics an electron is described by a wave function ψ(x, t), and |ψ|² gives the probability of finding it at x. The time-dependent Schrödinger equation moves ψ forward in time. A localized electron is a wave packet: a bundle of plane waves with a spread of momenta, and therefore of energies. Inside a barrier taller than the electron’s energy, the wave does not stop dead. It decays exponentially, so if the barrier is thin enough some of the wave emerges on the far side. This is tunneling, which drives scanning tunneling microscopes, flash memory and nuclear fusion in the Sun. The same wave nature makes an electron partly reflect even from a barrier it has enough energy to cross, and lets two barriers together pass more than one alone when the energy matches a resonance between them.',
      equations: [
        {
          label: 'Time-Dependent Schrödinger Equation',
          latex: 'i\\hbar\\frac{\\partial \\psi}{\\partial t} = -\\frac{\\hbar^2}{2m}\\frac{\\partial^2 \\psi}{\\partial x^2} + V(x)\\,\\psi',
          explanation:
            'Total probability ∫|ψ|² dx is conserved. Here ħ²/2m = 0.0381 eV·nm² for an electron, so nanometre barriers and electron-volt energies are the natural scale.',
        },
        {
          label: 'Tunneling Probability (single barrier, E < V₀)',
          latex: 'T = \\left[1 + \\frac{V_0^2 \\sinh^2(\\kappa a)}{4E(V_0 - E)}\\right]^{-1}, \\quad \\kappa = \\frac{\\sqrt{2m(V_0 - E)}}{\\hbar}',
          explanation:
            'For thick barriers T ≈ 16(E/V₀)(1 − E/V₀) e^{−2κa}: transmission falls exponentially with width. The lab averages T(E) over the packet’s energy spread to predict the measured value.',
        },
        {
          label: 'Free Packet Spreading',
          latex: '\\sigma(t) = \\sigma_0\\sqrt{1 + \\left(\\frac{\\hbar t}{2m\\sigma_0^2}\\right)^2}',
          explanation:
            'A packet of width σ₀ contains momenta spread by Δp = ħ/2σ₀, so its fastest and slowest parts separate. Narrow packets spread fastest, and Δx·Δp grows above its minimum ħ/2.',
        },
        {
          label: 'de Broglie Wavelength & Group Velocity',
          latex: '\\lambda = \\frac{h}{p} = \\frac{2\\pi}{k_0}, \\qquad v_g = \\frac{\\hbar k_0}{m}',
          explanation:
            'A 4 eV electron has λ ≈ 0.6 nm, comparable to the barriers here. That is why wave effects dominate. The packet as a whole moves at the classical speed v_g.',
        },
      ],
      assumptions: [
        'Crank–Nicolson time stepping (Δt = 0.01 fs) is unitary: total probability is conserved to about 10⁻¹². Complex absorbing potentials at both ends remove outgoing waves, and the probability they absorb is tracked exactly, so R + T + P(in barrier) = 1 to round-off.',
        'Second-order finite differences on a 0.01 nm grid. Numerical dispersion makes packets move and spread ~0.3–1% slower than the continuum formulas at 5 eV. Transmission agrees with transfer-matrix theory to within 0.005.',
        'One spinless, non-relativistic electron in one dimension, with sharp-edged rectangular barriers. Real barriers (oxide layers, STM gaps) have smooth profiles and image-charge effects.',
        'Theory curves come from continuum transfer matrices for the same piecewise-constant potential, averaged over the packet’s Gaussian momentum distribution.',
      ],
      experiments: [
        {
          title: 'Through a Forbidden Wall',
          prompt:
            'Choose "Tunneling Barrier" (E₀ = 4 eV, V₀ = 6 eV) and watch the classical particle and the packet. Then increase Barrier Width from 0.20 to 0.30 and 0.40 nm.',
          takeaway:
            'The classical particle bounces back every time, but about 18% of the wave tunnels through. Doubling the width to 0.4 nm cuts T about 15×, to roughly 1%, because the wave decays as e^{−κx} inside the barrier. That exponential sensitivity lets a scanning tunneling microscope resolve single atoms.',
        },
        {
          title: 'Spreading and the Uncertainty Principle',
          prompt:
            'Choose "Free Wave Packet" (σ₀ = 0.6 nm) and watch σ(t) and Δx·Δp. Then set σ₀ = 1.5 nm and run it again.',
          takeaway:
            'With no forces at all, the 0.6 nm packet widens about 6× before it reaches the edge, while the 1.5 nm packet grows only ~1.3×. Squeezing a packet in space broadens its momentum spread, so its parts drift apart faster. Δx·Δp starts at its minimum ħ/2 and only grows.',
        },
        {
          title: 'Two Barriers Beat One (Sometimes)',
          prompt:
            'Choose "Resonant Double Barrier" (E₀ = 2.38 eV) and compare T with the transmission spectrum. Then move E₀ to 2.0 eV and to 2.6 eV.',
          takeaway:
            'On resonance the packet passes ~34%, more than twice the ~13% one barrier alone would allow, because the wave bounces between the barriers and interferes constructively. Off resonance it drops below 1%. Resonant-tunneling diodes exploit these sharp peaks. The packet’s T stays below the plane-wave peak of 1 because only part of its energy spread fits inside the narrow resonance.',
        },
      ],
    },
  },
  {
    id: 'quantum-bound-states',
    title: 'Bound States & Energy Quantization',
    subtitle:
      'Trap an electron in a box, a spring-like potential, a finite well or a double well. Only certain energies are allowed, and superpositions of them slosh, tunnel and revive.',
    domain: 'quantum',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 6',
    tags: ['Energy Levels', 'Superposition', 'Measurement', 'Quantum Revival', 'Double-Well Tunneling'],
    equationPreview: '\\hat{H}\\varphi_n = E_n\\varphi_n, \\quad \\psi(t) = \\sum_n c_n \\varphi_n e^{-iE_n t/\\hbar}',
    summary:
      'Pick energy levels to build superpositions, measure energy or position to collapse the state, and watch a scrambled wave packet reassemble perfectly at the revival time.',
    component: lab(() => import('./quantum-bound-states'), 'QuantumBoundStatesLab'),
    theory: {
      overview:
        'When an electron is confined, its wave must fit the trap, so only a discrete set of energies Eₙ is allowed. That is energy quantization, the origin of atomic spectra, quantum dots and lasers. Each allowed energy has a stationary state φₙ whose probability density never changes. Any other state is a superposition Σ cₙφₙ. Because each component’s phase rotates at its own rate Eₙ/ħ, superpositions move: the density sloshes at the Bohr frequencies (Eₙ − Eₘ)/h, which are exactly the frequencies of light the system absorbs or emits. Measuring the energy returns one Eₙ with probability |cₙ|² and leaves the electron in that stationary state.',
      equations: [
        {
          label: 'Particle in a Box',
          latex: 'E_n = \\frac{\\hbar^2\\pi^2 n^2}{2 m L^2}, \\qquad \\varphi_n(x) = \\sqrt{\\tfrac{2}{L}}\\,\\sin\\frac{n\\pi x}{L}',
          explanation:
            'A whole number of half-wavelengths must fit in the box. For an electron in a 1 nm box E₁ ≈ 0.38 eV, and the levels grow as n². There is no zero-energy state: confinement always costs kinetic energy.',
        },
        {
          label: 'Harmonic Oscillator',
          latex: 'E_n = \\hbar\\omega\\left(n + \\tfrac{1}{2}\\right), \\quad n = 0, 1, 2, \\ldots',
          explanation:
            'Evenly spaced levels mean every Bohr frequency is a multiple of ω. A displaced ground state (a coherent state) therefore swings back and forth forever without spreading, just like a classical pendulum.',
        },
        {
          label: 'Time Evolution of a Superposition',
          latex: '\\psi(x,t) = \\sum_n c_n\\,\\varphi_n(x)\\,e^{-iE_n t/\\hbar}, \\qquad P(E_n) = |c_n|^2',
          explanation:
            'For two levels the density oscillates with period h/|E₂ − E₁|. The lab evolves states exactly this way, so energy is conserved exactly and there is no time-step error.',
        },
        {
          label: 'Quantum Revival (box)',
          latex: 'T_{\\text{rev}} = \\frac{h}{E_1} = \\frac{4 m L^2}{\\pi\\hbar}',
          explanation:
            'Because every Eₙ is an integer multiple of E₁, all phases e^{−iEₙt/ħ} line up again after T_rev, and any packet reassembles exactly. At simple fractions of T_rev it appears as several smaller copies.',
        },
      ],
      assumptions: [
        'Box and oscillator use exact analytic eigenstates, so level spacings, oscillation periods and the revival are exact. Finite and double wells use eigenstates of a finite-difference Hamiltonian (Δx ≈ 3–5 pm), found by Sturm-sequence bisection and inverse iteration. Their energies match the continuum transcendental equations to within ~0.3 meV.',
        'Time evolution is spectral, ψ(t) = Σ cₙφₙe^{−iEₙt/ħ}, which is exact for a time-independent potential. Packets are expanded in up to 60 levels, and the sidebar reports if the basis captures less than 100%.',
        'The finite well sits inside a larger computational box (±4 nm) with hard walls. Only levels with E < 0 are truly bound. A sharp position measurement can kick part of the electron above the well, where it then bounces off those outer walls.',
        'A position measurement is modelled as collapse to a 0.04 nm Gaussian at a position drawn from |ψ|². An energy measurement collapses exactly onto one eigenstate with probability |cₙ|².',
        'One spinless, non-relativistic electron in one dimension. Simulated time runs 2 fs per second at 1x.',
      ],
      experiments: [
        {
          title: 'Stationary States and Collapse',
          prompt:
            'Choose "Particle in a Box" (n = 1 + 2) and compare the measured slosh period with h/ΔE. Press Measure Energy a few times, re-selecting n = 1 and 2 in between. Then try n = 1 + 3.',
          takeaway:
            'The superposition sloshes with period h/(E₂ − E₁) = 3.67 fs. A measurement returns E₁ or E₂ about half the time each, and afterwards the density freezes: a single level is a stationary state. With n = 1 + 3 the density "breathes" symmetrically instead of sloshing, because both states are even about the centre.',
        },
        {
          title: 'Tunneling Back and Forth',
          prompt:
            'Choose "Double Well". The electron starts in the left well. Watch P(left half) and the space-time picture, then raise the Barrier Width from 0.12 to 0.20 nm.',
          takeaway:
            'The electron tunnels to the right well and back with period h/(E₂ − E₁) ≈ 13 fs, even though its energy is far below the barrier. Widening the barrier shrinks the splitting exponentially, and the period nearly doubles to ~25 fs. The ammonia maser and many qubit designs use this two-state tunneling.',
        },
        {
          title: 'A Packet That Falls Apart, Then Reassembles',
          prompt:
            'Choose "Quantum Revival" and watch for about 11 fs (one revival time), using the space-time picture as a map. Then change the Box Width to 2 nm.',
          takeaway:
            'The packet bounces a few times, smears into an apparently random interference pattern, then reforms almost perfectly at T_rev = h/E₁ ≈ 11 fs. Two half-size copies appear at T_rev/2. The carpet’s fractal-looking pattern is a "quantum carpet". Doubling L makes T_rev four times longer (≈ 44 fs), since T_rev ∝ L².',
        },
      ],
    },
  },
  {
    id: 'hydrogen-atom',
    title: "Schrödinger's Hydrogen Atom & Orbitals",
    subtitle:
      'Explore the electron-cloud model that replaced Bohr’s orbits: rotate exact 1s, 2p, 3d and 4f orbitals, compare with Bohr’s radii, and emit the photons that make hydrogen’s spectrum.',
    domain: 'quantum',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 6',
    tags: ['Hydrogen Atom', 'Orbitals', 'Quantum Numbers', 'Spectral Lines', 'Selection Rules'],
    equationPreview: '\\psi_{n\\ell m} = R_{n\\ell}(r)\\,Y_{\\ell m}(\\theta,\\varphi), \\quad E_n = -\\frac{13.6\\ \\text{eV}}{n^2}',
    summary:
      'Electron clouds sampled from exact wave functions, Bohr vs. Schrödinger radii, computed selection rules and lifetimes, and a hydrogen spectrum you build one photon at a time.',
    component: lab(() => import('./hydrogen-atom'), 'HydrogenAtomLab'),
    theory: {
      overview:
        'Bohr pictured the electron in hydrogen on fixed circular orbits. In 1926 Schrödinger replaced them with standing waves of the electron around the proton. Solving his equation for the Coulomb potential gives wave functions labelled by three quantum numbers: n sets the energy and size, l the shape (s, p, d, f) and m the orientation. |ψ|² is a probability cloud, not a path. The energies agree exactly with Bohr’s formula, but the electron has no orbit: a 1s electron is most likely found at Bohr’s radius a₀, yet it can be anywhere. Light is emitted when the atom is in a superposition of two levels: its charge cloud then oscillates at ΔE/h and radiates a photon of exactly that frequency. That is why hydrogen glows at only a few sharp wavelengths.',
      equations: [
        {
          label: 'Energy Levels',
          latex: 'E_n = -\\frac{m_e e^4}{8\\varepsilon_0^2 h^2}\\,\\frac{1}{n^2} \\approx -\\frac{13.6\\ \\text{eV}}{n^2}',
          explanation:
            'The energy depends only on n, so each level holds n² orbitals (all l < n and −l ≤ m ≤ l) with exactly the same energy.',
        },
        {
          label: 'Orbitals = Radial × Angular',
          latex: '\\psi_{n\\ell m} = R_{n\\ell}(r)\\,Y_{\\ell m}(\\theta, \\varphi), \\qquad P(r) = r^2 |R_{n\\ell}|^2',
          explanation:
            'R has n − l − 1 radial nodes (spheres) and Y has l angular nodes (planes or cones). For l = n − 1 the most probable radius is exactly Bohr’s n²a₀.',
        },
        {
          label: 'Photon Wavelengths (Rydberg)',
          latex: '\\frac{1}{\\lambda} = R_H\\left(\\frac{1}{n_\\text{low}^2} - \\frac{1}{n_\\text{up}^2}\\right)',
          explanation:
            'Jumps down to n = 1 give the ultraviolet Lyman series, to n = 2 the visible Balmer series (Hα at 656 nm is red), and to n = 3 the infrared Paschen series.',
        },
        {
          label: 'Selection Rule & Emission Rate',
          latex: 'A = \\frac{\\omega^3 |\\langle b|e\\mathbf{r}|a\\rangle|^2}{3\\pi\\varepsilon_0\\hbar c^3}, \\qquad \\Delta\\ell = \\pm 1',
          explanation:
            'A photon is emitted only if the superposition has an oscillating dipole, ⟨b|r|a⟩ ≠ 0, which requires Δl = ±1. The lab computes these integrals directly, so 2s → 1s comes out forbidden and the lifetimes follow from A.',
        },
      ],
      assumptions: [
        'Exact non-relativistic hydrogen eigenfunctions (Laguerre polynomials × real spherical harmonics). Fine structure, the Lamb shift and spin are ignored, so all states with the same n share one energy.',
        'Energies use the reduced-mass Rydberg R_H = 13.598 eV, so wavelengths match measured vacuum values (Hα = 656.47 nm). Lengths are in Bohr radii a₀ = 0.0529 nm.',
        'The electron cloud is an exact random sample of |ψ|²: radius drawn from r²R² by inverse CDF and direction from |Y|² by rejection. Point density is probability density.',
        'Dipole matrix elements use Simpson (radial) and Gauss–Legendre (angular) quadrature. The computed lifetimes (2p: 1.60 ns, 3p: 5.28 ns, 3s: 159 ns, 4f: 72.6 ns) agree with published values to within ~1%.',
        'A superposition is shown with equal weights, and its charge oscillation is slowed by ~10¹⁵ so you can see it. "Emit Photon" collapses the state to the lower level, a simplified picture of spontaneous emission.',
      ],
      experiments: [
        {
          title: 'Bohr Was Half Right',
          prompt:
            'Choose "Ground State 1s", turn on Bohr Orbit, and compare the cloud and the radial plot with Bohr’s circle. Repeat for n = 2, l = 1 and n = 3, l = 2.',
          takeaway:
            'The most probable radius is exactly n²a₀, Bohr’s orbit radius, and the energies match his formula too. But the electron is a cloud spread over all distances, not a particle on a track. For lower l at the same n (2s, 3s) the cloud gains radial nodes and spreads further out.',
        },
        {
          title: 'Why Hydrogen Glows Red',
          prompt:
            'Choose "Balmer Hα (3d → 2p)". Watch the cloud slosh, then press Emit Photon. Next try "Lyman α", and set up 4p + 2s to find the cyan Hβ line.',
          takeaway:
            'A superposition makes the charge cloud oscillate at ΔE/h. That oscillating dipole radiates exactly one photon wavelength: 656.47 nm for 3 → 2 (red), 121.57 nm for 2 → 1 (ultraviolet) and 486.27 nm for 4 → 2. Collect enough photons and the spectrum shows hydrogen’s fingerprint lines.',
        },
        {
          title: 'The Forbidden Transition',
          prompt:
            'Choose "Forbidden 2s → 1s" and watch the cloud, then press Emit Photon. Compare the 2p and 2s lifetimes by selecting each on its own.',
          takeaway:
            'In 2s + 1s the cloud only breathes in and out symmetrically. With no oscillating dipole, ⟨1s|r|2s⟩ = 0 and no single photon can be emitted. 2p decays in 1.6 ns, but 2s is metastable: real 2s atoms live ~0.12 s and finally decay by emitting two photons at once.',
        },
      ],
    },
  },
  {
    id: 'electron-double-slit',
    title: 'Electron Double Slit: Wave–Particle Duality',
    subtitle:
      'Send electrons through two slits one at a time. Each lands as a single dot, yet together they paint an interference pattern, until you try to watch which slit they use.',
    domain: 'quantum',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 6',
    tags: ['Wave–Particle Duality', 'Interference', 'Which-Path', 'Complementarity', 'Fresnel Diffraction'],
    equationPreview: 'P(x) = |\\psi_1(x) + \\psi_2(x)|^2 \\neq |\\psi_1|^2 + |\\psi_2|^2',
    summary:
      'Electrons build an interference pattern dot by dot (Bach et al. 2013 geometry). Close a slit, switch on a which-path detector, or move the screen in close to see the slits’ shadows.',
    component: lab(() => import('./electron-double-slit'), 'ElectronDoubleSlitLab'),
    theory: {
      overview:
        'Feynman called the double-slit experiment the "only mystery" of quantum mechanics. Every electron is detected as a single dot at one place on the screen, so it behaves like a particle. But where the dots land follows |ψ₁ + ψ₂|²: the waves from both slits add before squaring, producing bright and dark fringes no particle picture can explain. The pattern appears even when electrons pass through one at a time, so each electron interferes with itself. If anything records which slit the electron used, the interference term disappears and the screen shows just the sum of two single-slit patterns. The more which-path information is available (D), the lower the fringe visibility (V), with V² + D² ≤ 1.',
      equations: [
        {
          label: 'Adding Amplitudes, Not Probabilities',
          latex: 'P(x) = |\\psi_1 + \\psi_2|^2 = |\\psi_1|^2 + |\\psi_2|^2 + 2\\,\\mathrm{Re}(\\psi_1^* \\psi_2)',
          explanation:
            'The last term is the interference. It makes some places on the screen less likely with both slits open than with just one, which is impossible for classical particles.',
        },
        {
          label: 'de Broglie Wavelength & Fringe Spacing',
          latex: '\\lambda = \\frac{h}{p}, \\qquad \\Delta x = \\frac{\\lambda L}{d}',
          explanation:
            'A 600 eV electron has λ ≈ 50 pm, about 10,000× shorter than visible light. That is why the slits must be nanometre-scale and the fringes are only tens of micrometres apart even with a 24 cm flight path.',
        },
        {
          label: 'Single-Slit Envelope (far field)',
          latex: 'P(x) \\propto \\cos^2\\!\\left(\\frac{\\pi d x}{\\lambda L}\\right)\\,\\mathrm{sinc}^2\\!\\left(\\frac{\\pi a x}{\\lambda L}\\right)',
          explanation:
            'The fringes sit under the diffraction envelope of one slit of width a, so about 2d/a fringes fit in the central band. The lab computes the exact Fresnel integrals instead, which reduce to this formula far from the slits.',
        },
        {
          label: 'Which-Path Duality (Englert)',
          latex: 'V^2 + D^2 \\le 1',
          explanation:
            'D measures how well a detector can tell which slit was used (0 = not at all, 1 = perfectly). Perfect which-path information (D = 1) forces zero fringe visibility.',
        },
      ],
      assumptions: [
        'Each slit’s contribution is the exact paraxial (Fresnel) diffraction integral of a uniformly lit top-hat slit, evaluated with Fresnel integrals C and S. It is valid from right behind the slits to the far field, where it matches the cos²·sinc² formula to better than 10⁻⁶.',
        'Electrons arrive one at a time and never interact with each other. Each is detected at a position drawn at random from |ψ|². The vertical position along the long slits is uniform.',
        'The de Broglie wavelength uses relativistic momentum, (pc)² = E² + 2E·mc². That changes λ by 0.03% at 600 eV and 2.4% at 50 keV.',
        'A perfectly coherent, monochromatic beam and ideal slits with no charging. The which-path detector is modelled by its distinguishability D, which scales the interference term by V = √(1 − D²).',
        'Default geometry follows Bach et al., New J. Phys. 15, 033018 (2013): 600 eV electrons, 62 nm slits 272 nm apart, detector 24 cm away. The side view of the apparatus is not to scale.',
      ],
      experiments: [
        {
          title: 'One Electron at a Time',
          prompt:
            'Choose "Double Slit (Bach 2013)" at 40 electrons per second and watch the first 50 dots. Then raise the rate to 1000 /s and compare the histogram with the |ψ|² prediction.',
          takeaway:
            'Early on the dots look random, and each electron arrives whole, in one place. After a few thousand, bright and dark fringes emerge exactly where |ψ₁ + ψ₂|² predicts, every 44 µm. No electron ever lands in the dark fringes, even though each one went through alone.',
        },
        {
          title: 'Closing a Slit Adds Electrons to Dark Fringes',
          prompt:
            'Clear the screen and choose Left Only. Look at the positions that were dark fringes before. Then compare with Both Open.',
          takeaway:
            'With one slit open, electrons land at positions that were empty with two slits open. Opening a second path reduced the chance of arriving there, which only waves can do. The amber dashed curve shows what you would get if the probabilities simply added.',
        },
        {
          title: 'Watching Destroys the Pattern',
          prompt:
            'Choose "Which-Path Detector" (D = 1), let it collect, and read the fringe contrast. Then lower D to 0.8 and 0.6, clearing the screen each time.',
          takeaway:
            'With perfect which-path information the fringes vanish and the screen shows two overlapping single-slit bands. Partial information leaves partial fringes: D = 0.8 gives V = 0.6, and D = 0.6 gives V = 0.8, following V² + D² = 1. Knowing the path and seeing interference are complementary.',
        },
      ],
    },
  },
  {
    id: 'beam-bending',
    title: 'Beam Bending, Shear & Stress',
    subtitle:
      'Load steel, aluminium, titanium or timber beams and see where they bend, shear and yield: exact Euler–Bernoulli diagrams, cross-section stress profiles and a rolling load.',
    domain: 'mechanical',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 7',
    tags: ['Euler–Bernoulli', 'Shear & Moment Diagrams', 'Flexure Formula', 'Jourawski Shear', 'von Mises Yield'],
    equationPreview: 'EI\\,\\frac{d^2 w}{dx^2} = -M(x), \\qquad \\sigma = \\frac{M y}{I}',
    summary:
      'Shear force, bending moment and deflection diagrams update together as you load a beam. Inspect σ(y) and τ(y) at any section, compare I-beams, tubes and timber, roll a load across the span and balance an overhang.',
    component: lab(() => import('./beam-bending'), 'BeamBendingLab'),
    theory: {
      overview:
        'A beam carries load by bending. Cut it anywhere and the two pieces must hold each other in equilibrium through an internal shear force V and bending moment M. For the statically determinate beams here, statics alone fixes V(x) and M(x). The material and the shape of the cross-section decide only how much the beam bends and how highly it is stressed. Bending stress grows linearly from zero at the neutral axis to a maximum at the outer fibres, which is why I-beams put most of their material in flanges far from the axis. Shear stress is largest at the neutral axis and is carried mostly by the web. Engineers check two separate things: strength (does the stress stay below yield, with a safety margin?) and stiffness (does the beam sag less than about span/360?).',
      equations: [
        {
          label: 'Load, Shear & Moment',
          latex: '\\frac{dV}{dx} = -q(x), \\qquad \\frac{dM}{dx} = V(x)',
          explanation:
            'A downward load makes the shear diagram slope or step down, and the moment is the running area under the shear diagram. So M peaks where V crosses zero, and a point load P causes a jump of P in V and a kink in M.',
        },
        {
          label: 'Euler–Bernoulli Elastic Curve',
          latex: 'EI\\,\\frac{d^2 w}{dx^2} = -M(x), \\qquad w_{\\max} = \\frac{PL^3}{48\\,EI}',
          explanation:
            'Curvature is proportional to the moment and inversely proportional to the flexural rigidity EI (w is measured downward). Integrating twice with the support conditions gives classics like PL³/48EI for a central point load on a simply supported beam. The lab integrates exactly with Macaulay brackets ⟨x − a⟩ⁿ.',
        },
        {
          label: 'Flexure Formula',
          latex: '\\sigma = \\frac{M\\,y}{I}, \\qquad \\sigma_{\\max} = \\frac{M}{S}, \\quad S = \\frac{I}{h/2}',
          explanation:
            'Stress varies linearly through the depth: compression on one side of the neutral axis, tension on the other. Making a section deeper raises I much faster than its area, which is why beams are deep and narrow.',
        },
        {
          label: 'Transverse Shear & First Yield',
          latex: '\\tau = \\frac{V\\,Q(y)}{I\\,b(y)}, \\qquad \\sigma_{vm} = \\sqrt{\\sigma^2 + 3\\tau^2} \\le \\sigma_y',
          explanation:
            'In Jourawski’s formula, Q is the first moment of the area beyond height y and b is the width cut there. τ peaks at the neutral axis (1.5 V/A for a rectangle) and jumps where a thin web meets a wide flange. A metal first yields where the von Mises stress σ_vm reaches σ_y.',
        },
      ],
      assumptions: [
        'Euler–Bernoulli theory: plane sections stay plane and perpendicular to the neutral axis, slopes are small, and shear deformation is neglected. This is accurate for slender beams (L/h above about 10). The lab warns you when the beam is stubbier.',
        'All three support layouts are statically determinate, so the reactions, V(x) and M(x) come from statics alone and do not depend on the material. Deflections are exact closed-form Macaulay integrals. Peak values are searched on a 241-point grid plus both sides of every load and support and every zero-shear point.',
        'The material is linear-elastic, isotropic and homogeneous up to the failure criterion. Metals use von Mises first yield. Timber (glulam GL28h) is orthotropic, so it is checked separately against its bending strength f_m = 28 MPa and its much lower shear strength f_v = 3.5 MPa. Results past U = 1 are not valid.',
        'Jourawski’s τ is the average across the cut width b(y). Horizontal shear flow in the flanges, stress concentrations under point loads and supports, bearing stresses, and lateral-torsional or local buckling are not modelled. Real slender I-beams are often limited by buckling before they yield.',
        'Section shapes keep fixed proportions as the depth h changes: I-beam flanges 0.65h × 0.10h with a 0.07h web, a box 0.65h wide with 0.08h walls, a pipe with a 0.1h wall, and a rectangle 0.5h wide. The rolling load moves quasi-statically (no dynamic amplification). f₁ is the exact Euler–Bernoulli fundamental frequency of the unloaded beam, with β₁L solved numerically for the overhang. Deflections are exaggerated on screen by the factor shown top-right.',
      ],
      experiments: [
        {
          title: 'Stiffness Is Not Strength',
          prompt:
            'Load the Steel Girder, turn Self-Weight OFF and note the peak bending stress and the deflection. Switch the material to Al 6061-T6, then Ti-6Al-4V. Finally load the Timber Floor Beam and compare its safety factor with its deflection.',
          takeaway:
            'The stress stays at 53.1 MPa for every metal. M comes from statics, and σ = M/S depends only on the shape. Deflection scales with 1/E: 7.4 mm in steel, 21.6 mm in aluminium (E is 2.9× lower) and 13.1 mm in titanium. The timber beam is strong enough (n ≈ 1.6) but sags L/181, about twice the usual L/360 limit for floors. For timber floors, stiffness usually governs, not strength.',
        },
        {
          title: 'A Truck Crossing the Bridge',
          prompt:
            'Load the Steel Girder and press Play to roll the 80 kN load across the span. Watch R_A and the moment diagram, and let the dashed moment envelope build up over a full pass.',
          takeaway:
            'R_A changes linearly with the load position: the influence line of a reaction is a straight line. The moment under the load is P·a(L − a)/L, so the envelope is a parabola peaking at midspan. There the load contributes 160 kN·m and the uniform load 58.3 kN·m, 218.3 kN·m in total. That is the moment the girder must be designed for, even though the load spends most of its time elsewhere.',
        },
        {
          title: 'Balance the Overhang',
          prompt:
            'Load Overhang Balance (12 kN/m over 10 m). Slide Support B from 0.60 L towards 0.95 L while watching the moment diagram, and find the position that makes the largest |M| as small as possible.',
          takeaway:
            'At 0.60 L the hogging moment over the overhang dominates (−96 kN·m). Near 0.95 L the beam is almost simply supported (+135 kN·m sagging). The optimum is where hogging over B equals sagging in the span, at b = L/√2 ≈ 0.707 L. There |M| is only 51.5 kN·m, about a third of the 150 kN·m (qL²/8) of the same beam supported at its ends.',
        },
      ],
    },
  },
  {
    id: 'tensile-test',
    title: 'Tensile Test: Stress–Strain, Yield & Necking',
    subtitle:
      'Pull steel, aluminium, copper, titanium and a ceramic apart in a virtual testing machine. Yielding, necking and fracture emerge from the material model, not from a drawn curve.',
    domain: 'mechanical',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 7',
    tags: ['Stress–Strain Curve', 'Yield & UTS', 'Necking (Considère)', 'Lüders Bands', 'True Stress & Bridgman'],
    equationPreview: '\\sigma_t = \\sigma_e(1+e), \\qquad \\frac{d\\sigma_t}{d\\varepsilon_t} = \\sigma_t',
    summary:
      'Pull a specimen to fracture and read off E, yield strength, UTS, elongation and toughness. Watch a Lüders band sweep through steel and a neck form at the maximum load, unload and reload to see work hardening, and compare five materials on one chart.',
    component: lab(() => import('./tensile-test'), 'TensileTestLab'),
    theory: {
      overview:
        'The tensile test is the workhorse of materials engineering. A specimen is pulled at a steady rate while a load cell measures the force and an extensometer measures the stretch. The stress–strain curve shows, in order: a straight elastic line (Hooke’s law, slope E); yielding, where dislocations start to move (low-carbon steel shows a sharp upper yield point and a Lüders band that sweeps along the bar); uniform plastic stretching with strain hardening; necking at the maximum load; and fracture. Engineering stress divides the force by the original area, so it falls once the neck forms, while the true stress in the neck keeps rising until the specimen breaks. One curve gives stiffness, yield strength, tensile strength, ductility and toughness.',
      equations: [
        {
          label: 'Engineering vs. True Stress & Strain',
          latex: '\\sigma_e = \\frac{F}{A_0},\\;\\; e = \\frac{\\Delta L}{L_0} \\qquad \\sigma_t = \\frac{F}{A} = \\sigma_e(1+e),\\;\\; \\varepsilon_t = \\ln(1+e)',
          explanation:
            'Plastic flow conserves volume (A·L = A₀·L₀), which gives these conversions. They hold only while the gauge stretches uniformly. After necking, the true values must come from the neck’s own area, ε_t = ln(A₀/A).',
        },
        {
          label: 'Hooke’s Law, 0.2 % Offset & Resilience',
          latex: '\\sigma = E\\,e, \\qquad \\sigma_y:\\; \\sigma = E\\,(e - 0.002), \\qquad U_r = \\frac{\\sigma_y^2}{2E}',
          explanation:
            'Metals without a sharp yield point are given a yield strength where the curve crosses a line parallel to the elastic slope, offset by 0.2 % strain. The resilience is the elastic energy per volume stored up to yield.',
        },
        {
          label: 'Strain Hardening & Considère’s Criterion',
          latex: '\\sigma_t = K(\\varepsilon_0 + \\varepsilon_p)^n, \\qquad \\frac{d\\sigma_t}{d\\varepsilon_t} = \\sigma_t \\;\\Rightarrow\\; \\varepsilon_u \\approx n',
          explanation:
            'The load F = σ_t·A peaks when hardening can no longer make up for the shrinking area. For this power-law (Swift) curve that happens at a true strain of about n, the hardening exponent. So high-n copper stretches uniformly much further than low-n titanium.',
        },
        {
          label: 'Toughness & Bridgman’s Neck Correction',
          latex: 'U_T = \\int_0^{e_f} \\sigma_e\\,de, \\qquad \\sigma_{\\text{flow}} = \\frac{F/A}{(1 + 2R/a)\\,\\ln(1 + a/2R)}',
          explanation:
            'Toughness is the energy absorbed per volume up to fracture (1 MJ/m³ = 1 J/cm³). The stress in a neck is triaxial, so the average axial stress F/A overestimates the flow stress. Bridgman’s factor, with neck radius a and profile radius R, corrects for this.',
        },
      ],
      assumptions: [
        'The gauge length is a 1D bar of 80 slices that carry the same force and conserve volume. Grips, shoulders and the testing machine are rigid, and the extensometer spans the whole gauge length. Lateral contraction is followed only through each slice’s area.',
        'Each slice is elastic–viscoplastic: Hooke’s law plus plastic flow at a rate ∝ (σ_eq/σ_flow)^(1/m), with Swift hardening and m = 0.005. The rate is referenced to the nominal strain rate, so the curve does not depend on the crosshead speed.',
        'A smooth 0.5 % dip in area, about one diameter wide, at mid-gauge seeds the neck. Real necks are shaped by 3D geometry that a 1D model cannot capture, so the dip was sized to give handbook elongations for the standard 12.5 mm × 50 mm specimen. Trends with L₀ and d₀ then follow from the model.',
        'Neck triaxiality uses Bridgman’s factor with the empirical neck shape a/R = 1.1(ε − ε_u) (Le Roy et al., 1981), where ε − ε_u is the extra strain in the neck. Unloading is purely elastic (no Bauschinger effect or hysteresis).',
        'Yield-point steel: a slice must reach the upper yield stress unless a neighbouring slice has already yielded, which lets Lüders band fronts run along the bar at the lower yield stress. Real plateaus show small serrations that this model smooths out.',
        'Ductile slices break when the neck’s true strain reaches ln(1/(1 − RA)) for the material’s typical reduction of area. The ceramic breaks at a fixed 260 MPa, although real ceramics scatter widely (Weibull statistics). Properties are representative room-temperature handbook values, not certified data.',
      ],
      experiments: [
        {
          title: 'Strong, Stiff, Ductile or Tough?',
          prompt:
            'Press Overlay All Materials (or run each material in turn). Compare the slopes, the peak heights, how far each curve reaches, and the area under it. Which material is stiffest, strongest, most ductile and toughest?',
          takeaway:
            'Alumina is the stiffest (E = 370 GPa) yet breaks at 0.07 % strain. Titanium is the strongest (UTS 951 MPa) but stretches only 12 %. Copper is weak (228 MPa) but stretches 60 %. Steel combines strength and ductility and is the toughest: 156 MJ/m³, about 1,700 times alumina’s 0.09 MJ/m³. Stiffness, strength, ductility and toughness are four different properties.',
        },
        {
          title: 'Cold Work: Unload and Reload',
          prompt:
            'Run steel and press Unload to Zero when the strain reaches about 10 %. Read the permanent set, then press ▶ to reload and watch where the line bends over again.',
          takeaway:
            'Unloading follows a straight line with slope E, leaving a permanent set of about 9.8 %. On reloading the steel stays elastic up to about 394 MPa, far above its original 290 MPa yield: strain hardening (cold work) has raised the yield strength. The curve then rejoins the original one with the same UTS (415 MPa) and elongation (39.6 %). The metal remembers its plastic strain, not the cycle.',
        },
        {
          title: 'The Neck and the Gauge Length',
          prompt:
            'Run steel with True Stress–Strain ON and watch the strain profile below the chart as the load passes its maximum. Then repeat with a gauge length of 25 mm and of 100 mm.',
          takeaway:
            'Up to the UTS the whole gauge stretches evenly. Just after it, strain piles up at mid-gauge while the rest stops (Considère). The engineering stress falls, but the true stress in the neck keeps rising to about 810 MPa (about 700 MPa after Bridgman’s correction). Because the neck’s stretch is local, elongation at break depends on the gauge length: 44 % at 25 mm, 40 % at 50 mm and 36 % at 100 mm. That is why standards fix L₀ (4 d₀ in ASTM E8).',
        },
      ],
    },
  },
  {
    id: 'reaction-kinetics',
    title: 'Reaction Kinetics: Collisions, Barriers & Catalysts',
    subtitle:
      'Watch molecules collide and react one by one. Only collisions energetic enough to cross the barrier react, which explains rate laws, reaction order, the Arrhenius equation, catalysts and thermal runaway.',
    domain: 'chemistry',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 8',
    tags: ['Collision Theory', 'Rate Laws & Order', 'Arrhenius Equation', 'Catalysis', 'Thermal Runaway'],
    equationPreview: 'k = A\\,e^{-E_a/RT}',
    summary:
      'A reactive gas of molecules in which A + B → C + D only when a collision beats the activation energy. Find the reaction order, build an Arrhenius plot from your own measured k, add a catalyst, and set off a thermal runaway.',
    component: lab(() => import('./reaction-kinetics'), 'ReactionKineticsLab'),
    theory: {
      overview:
        'Why do reactions speed up so much when heated, and what does a catalyst actually do? Here the answer comes from the molecules themselves. A and B fly around a box as hard disks and react only if they collide hard enough: the kinetic energy of their approach along the line joining their centres must reach the activation energy Eₐ, and they must be suitably oriented (steric factor p). Most collisions just bounce. The share of collisions energetic enough is e^(−Eₐ/RT), which is why heating by a few hundred kelvin can multiply the rate many times, and why lowering Eₐ with a catalyst works so well. Counting molecules over time gives the rate law, its order and the rate constant; repeating at several temperatures gives an Arrhenius plot.',
      equations: [
        {
          label: 'Rate Law & Integrated Forms',
          latex:
            '-\\frac{d[A]}{dt} = k[A][B] \\qquad \\frac{1}{[A]} = \\frac{1}{[A]_0} + kt \\qquad \\ln[A] = \\ln[A]_0 - k[B]_0\\,t',
          explanation:
            'One bimolecular step makes the rate proportional to both concentrations. With equal amounts, 1/[A] grows linearly in time (second order). With B in large excess, [B] barely changes, so ln[A] falls linearly (pseudo-first order). Concentrations here are molecules per nm² of the 2D box.',
        },
        {
          label: 'Collision Theory (2D)',
          latex: 'k = \\chi\\, p\\, d \\sqrt{\\frac{2\\pi RT}{\\mu}}\\; e^{-E_a/RT}',
          explanation:
            'd is the collision diameter, μ the reduced mass, p the steric factor and χ the dense-gas boost to the collision rate (about 1.2 here). The square root is the mean relative speed. The exponential is the share of collisions energetic enough to react.',
        },
        {
          label: 'Boltzmann Share of Energetic Collisions',
          latex: 'P\\left(E_{\\text{lc}} \\ge E_a\\right) = e^{-E_a/RT}',
          explanation:
            'In two dimensions the approach energy along the line of centres follows an exact exponential distribution with mean RT, so the share of collisions that can react is simply e^(−Eₐ/RT). For a 20 kJ/mol barrier that is 0.8 % at 500 K but 9 % at 1000 K.',
        },
        {
          label: 'Arrhenius Equation',
          latex: '\\ln k = \\ln A - \\frac{E_a}{R}\\cdot\\frac{1}{T}',
          explanation:
            'A plot of ln k against 1/T is nearly straight with slope −Eₐ/R. Because the collision rate itself grows as √T, the fitted (apparent) activation energy comes out about ½RT above the barrier: roughly 23 kJ/mol for a 20 kJ/mol barrier near 700 K.',
        },
      ],
      assumptions: [
        'Molecules are identical hard disks (d = 0.5 nm, M = 30 g/mol) in a periodic 32 × 18 nm box, so the box is a window into a larger, uniform gas. Motion is integrated in steps of at most 0.025 nm, and each collision is replayed from the exact moment of contact, so collision rates and energies match hard-disk theory to within about 1 %.',
        'A reaction happens when an A–B collision’s line-of-centres energy reaches Eₐ, with probability p. The products C and D are identical disks. The reaction enthalpy is released into, or taken from, their separating motion, so momentum and total energy are conserved exactly.',
        'Heat bath: each molecule meets an inert solvent or buffer gas about every 3 ps and leaves with fresh Maxwell velocities at the bath temperature (Andersen thermostat). The insulated box has no bath, so the gas heats or cools as it reacts.',
        'The catalyst is modelled as an alternative pathway with a lower barrier and the same ΔH (a homogeneous catalyst). Real catalysts work through intermediates or surfaces, which are not simulated.',
        'With the reverse reaction on, C + D react back over a barrier of Eₐ − ΔH. For identical molecules this obeys detailed balance, so the mixture settles where [C][D]/[A][B] = K = e^(−ΔH/RT), with forward and reverse events continuing at equal rates (checked to within the counting noise). The measured k counts forward reactions only.',
        'Theory curves use the 2D collision-theory k with Henderson’s contact value χ = (1 − 7η/16)/(1 − η)². When many collisions react (Eₐ below about 3RT), reactions remove the fastest molecules faster than collisions replace them, and the measured k falls up to about 8 % below theory (the Prigogine–Xhrouet effect). With about 300 molecules, counts fluctuate visibly around the rate law, as they really do in small systems.',
        'Units are real (nm, ps, kJ/mol, K), but barriers are kept small (up to 40 kJ/mol) so reactions happen within picoseconds. Typical laboratory reactions have Eₐ = 50–100 kJ/mol and react in only about 1 of 10⁹ to 10¹⁸ collisions.',
      ],
      experiments: [
        {
          title: 'What Order Is It?',
          prompt:
            'Run Equal A and B to about 80 % conversion and switch the plot between ln[A] and 1/[A]. Then load B in Excess and compare the two plots again.',
          takeaway:
            'With equal amounts, 1/[A] vs t is the straight one (R² ≈ 0.99, against about 0.94 for ln[A]) and its slope is k: second order. With B in sixfold excess, [B] hardly changes, so ln[A] becomes the straight plot, with slope −k[B]₀. The same A + B step now looks first order. The order you measure depends on the conditions, not just on the molecules.',
        },
        {
          title: 'Heat, Barriers and Catalysts',
          prompt:
            'Let Equal A and B collect 80 or more reactions and press “Add k to plot”. Repeat at 500 K and at 1000 K (the k measurement restarts whenever T changes). Then go back to 700 K, switch on the catalyst and watch the collision-energy histogram.',
          takeaway:
            'Going from 500 K to 1000 K multiplies k about 16× (0.006 → 0.096 nm²/ps), mostly because the share of collisions above Eₐ grows from 0.8 % to 9 %. The Arrhenius slope gives Eₐ ≈ 23 ± 1 kJ/mol: the 20 kJ/mol barrier plus ½RT from the √T in the collision rate. The catalyst lowers the barrier to 10 kJ/mol, so at 700 K the energetic share jumps from 3.2 % to 18 % and k rises 5.6×, while ΔH and the products stay the same.',
        },
        {
          title: 'Thermal Runaway',
          prompt:
            'Load Thermal Runaway (insulated, ΔH = −25 kJ/mol, starting at 500 K) and watch the temperature trace in the amounts plot. Then switch the surroundings to Heat Bath with the same settings.',
          takeaway:
            'Each reaction releases heat that speeds up the next ones. The run crawls for about 100 ps, then the temperature shoots from about 600 K to 1600 K within 200 ps until the reactants run out, ending near 1960 K (the energy balance predicts 2000 K). In the heat bath the same reaction stays near 500 K, and only about a quarter of A has reacted after 800 ps. This feedback is why exothermic reactors need cooling.',
        },
      ],
    },
  },
  {
    id: 'chemical-equilibrium',
    title: 'Chemical Equilibrium & Le Chatelier',
    subtitle:
      'Squeeze a syringe of brown NO₂, plunge it into ice or boiling water, and run the Haber–Bosch ammonia reactor. Watch the reaction quotient Q relax back to K after every disturbance.',
    domain: 'chemistry',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 8',
    tags: ['Le Chatelier', 'Equilibrium Constant', 'Reaction Quotient', 'van ’t Hoff', 'Haber–Bosch'],
    equationPreview: 'Q \\to K = e^{-\\Delta G^\\circ/RT}',
    summary:
      'Disturb two classic equilibria with real thermodynamic data: N₂O₄ ⇌ 2NO₂ in a syringe and the Haber–Bosch synthesis of ammonia. Change volume, pressure, temperature and amounts, add inert gas or a catalyst, and watch Q relax to K while forward and reverse rates meet.',
    component: lab(() => import('./chemical-equilibrium'), 'ChemicalEquilibriumLab'),
    theory: {
      overview:
        'A reversible reaction never stops. It reaches a state where the forward and reverse reactions run at the same rate, so the composition holds still. The reaction quotient Q describes where a mixture is now; the equilibrium constant K, fixed by temperature alone, describes where it is heading. Le Chatelier’s principle sums up how an equilibrium responds to a disturbance: it shifts so as to partly undo it. Squeeze it and it makes fewer gas molecules; heat it and it runs in its endothermic direction; add a substance and it consumes some of it. Here you can disturb two classic systems, the brown NO₂/N₂O₄ mixture in a syringe and the Haber–Bosch ammonia synthesis, and watch Q relax back to K.',
      equations: [
        {
          label: 'Reaction Quotient & Equilibrium Constant',
          latex: 'Q = \\prod_i \\left(\\frac{p_i}{P^\\circ}\\right)^{\\nu_i}, \\qquad Q_{\\text{eq}} = K = e^{-\\Delta G^\\circ/RT}',
          explanation:
            'νᵢ are the stoichiometric coefficients, negative for reactants. For N₂O₄ ⇌ 2NO₂, Q = (p_NO₂/P°)² / (p_N₂O₄/P°). Q can take any value; only at equilibrium does it equal K.',
        },
        {
          label: 'Which Way Will It Go?',
          latex: '\\Delta G = RT \\ln\\frac{Q}{K}, \\qquad \\frac{r_{\\text{reverse}}}{r_{\\text{forward}}} = \\frac{Q}{K}',
          explanation:
            'If Q < K, ΔG < 0 and the reaction runs forward. If Q > K it runs backward. At Q = K the forward and reverse rates are equal: the equilibrium is dynamic, not stopped.',
        },
        {
          label: 'Temperature: van ’t Hoff',
          latex: '\\frac{d \\ln K}{dT} = \\frac{\\Delta H^\\circ}{RT^2}',
          explanation:
            'Only temperature changes K. For an endothermic reaction (ΔH° > 0, like N₂O₄ dissociating) K grows with T. For an exothermic one (ammonia synthesis, ΔH° ≈ −104 kJ near 700 K) K falls as T rises.',
        },
        {
          label: 'Pressure & Moles of Gas',
          latex: 'K = K_x \\left(\\frac{P}{P^\\circ}\\right)^{\\Delta n}',
          explanation:
            'K_x is the equilibrium ratio of mole fractions and Δn the change in the number of gas molecules (+1 for N₂O₄ → 2NO₂, −2 for N₂ + 3H₂ → 2NH₃). With K fixed, raising P must change K_x by P^(−Δn), favouring the side with fewer molecules. If Δn = 0, pressure has no effect.',
        },
      ],
      assumptions: [
        'Ideal gases. NO₂/N₂O₄ uses standard 298 K data (ΔH° = +57.2 kJ/mol, ΔS° = +175.8 J/(mol·K)), which holds well over 0–100 °C. Ammonia uses the Gillespie–Beattie correlation for K(T), which reproduces K_p = 1.6 × 10⁻⁴ atm⁻² at 400 °C. At 200–400 bar real gases deviate from ideal (fugacity), so real yields are a few percentage points higher than shown.',
        'The syringe sits in the water bath at fixed temperature, with its volume set by the plunger. The reactor is held at fixed temperature and pressure, and its volume follows; this is why argon dilutes the reactor but not the syringe.',
        'The kinetics are illustrative. NO₂/N₂O₄ uses elementary steps with a 57 kJ/mol dissociation barrier, slowed about a million-fold so that the real microsecond relaxation takes about a second. Ammonia uses a simple driving-force rate law with an iron-catalyst activation energy of 75 kJ/mol (230 kJ/mol without catalyst). In both, the reverse rate is the forward rate × Q/K, so equilibrium lands exactly where thermodynamics puts it.',
        'Each dot stands for many molecules (the amount is shown in the corner). Dots react only as the solver dictates: net changes are replayed as forward (yellow) or reverse (blue) events, and at equilibrium matched forward and reverse events keep appearing at the solver’s actual, equal rates.',
        'The syringe colour follows Beer–Lambert absorption by brown NO₂ (N₂O₄ is colourless). Condensing removes 90 % of the NH₃ at once, as the cooler of a real recycle loop does.',
      ],
      experiments: [
        {
          title: 'Squeeze the Syringe',
          prompt:
            'Let the syringe settle at 50 mL and 25 °C, then drag the plunger to 25 mL. Watch the colour, the NO₂ concentration and the Q vs K plot.',
          takeaway:
            'Halving the volume doubles every concentration at once, so the gas turns darker ([NO₂] 13.9 → 27.8 mM) and Q jumps to twice K. The mixture responds by pairing NO₂ into colourless N₂O₄, the side with fewer molecules, and [NO₂] settles at 20.2 mM: lighter than at the moment of squeezing, but still darker than before. The dissociation falls from 17 % to 13 %. K itself never changed.',
        },
        {
          title: 'Ice Bath, Boiling Bath',
          prompt:
            'Use the Ice bath and Boiling buttons and compare the colour, K and the dissociation. Then, at room temperature, add 1 mmol of argon.',
          takeaway:
            'Splitting N₂O₄ absorbs heat (ΔH° = +57.2 kJ/mol), so heating favours brown NO₂. K rises from 0.017 at 0 °C to 14.9 at 100 °C (about 860×) and the dissociation from 7 % to 79 %. Temperature is the only change that alters K itself. Argon added at fixed volume raises the total pressure but changes none of the partial pressures, so nothing shifts.',
        },
        {
          title: 'The Haber–Bosch Compromise',
          prompt:
            'Switch to Haber–Bosch (200 bar, 450 °C) and let it settle. Then try 300 °C, then 400 bar, condense out the NH₃, add argon, and switch off the catalyst.',
          takeaway:
            'At 450 °C and 200 bar only 24 % of the gas is NH₃ at equilibrium. At 300 °C it would be 61 %, but the catalysed reaction runs about 26× slower, which is why plants operate at 400–450 °C. Raising the pressure to 400 bar lifts the yield to 35 %, because 4 molecules become 2. Condensing out NH₃ drops Q below K, so more N₂ and H₂ react. Argon at constant pressure dilutes the mixture and pushes it back. Without the catalyst nothing happens, yet K is unchanged: a catalyst speeds up both directions equally.',
        },
      ],
    },
  },
  {
    id: 'special-relativity',
    title: 'Special Relativity: Spacetime, Twin Paradox & Simultaneity',
    subtitle:
      'Minkowski diagrams, Doppler light-pulse counting, Rindler hyperbolic acceleration, the Barn–Pole paradox, and cosmic-ray muons.',
    domain: 'relativity',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 9',
    tags: ['Lorentz Boost', 'Minkowski Diagram', 'Twin Paradox', 'Simultaneity'],
    equationPreview: '\\Delta s^2 = c^2\\Delta t^2 - \\Delta x^2, \\quad \\gamma = \\frac{1}{\\sqrt{1-\\beta^2}}',
    summary:
      'Resolve the Twin and Barn–Pole paradoxes on live Minkowski spacetime diagrams, compare Earth vs. muon rest frames, and drag spacetime events across invariant hyperbolas.',
    component: lab(() => import('./special-relativity'), 'SpecialRelativityLab'),
    theory: {
      overview:
        'Einstein’s two postulates—that the laws of physics and the speed of light c are identical in every inertial frame—force space and time to mix into a single four-dimensional geometry: Minkowski spacetime. Different observers disagree on elapsed time (time dilation), lengths (Lorentz contraction), and even whether distant events happen simultaneously, yet every observer measures the exact same invariant spacetime interval Δs² = c²Δt² − Δx².',
      equations: [
        {
          label: 'Lorentz Transformation & Factor',
          latex:
            "x' = \\gamma(x - \\beta ct), \\quad ct' = \\gamma(ct - \\beta x), \\quad \\gamma = \\frac{1}{\\sqrt{1 - \\beta^2}}",
          explanation:
            'Transforms coordinates from frame S to frame S′ moving at v = βc along +x. On a Minkowski diagram, both the x′ and ct′ axes tilt symmetrically toward the 45° light cone by angle arctan(β).',
        },
        {
          label: 'Invariant Spacetime Interval & Proper Time',
          latex:
            '\\Delta s^2 = (c\\Delta t)^2 - (\\Delta x)^2 = (c\\Delta t\')^2 - (\\Delta x\')^2, \\quad \\Delta\\tau = \\int \\sqrt{1 - \\beta(t)^2}\\,dt',
          explanation:
            'Timelike intervals (Δs² > 0) preserve causal order in all frames; along any curved worldline, a clock measures proper time Δτ—longest for an unaccelerated inertial path (why the stay-at-home twin ages more).',
        },
        {
          label: 'Relativity of Simultaneity',
          latex: '\\Delta t\' = 0 \\implies c\\Delta t = \\beta\\,\\Delta x',
          explanation:
            'Events simultaneous in S (Δt = 0) separated by Δx occur at Δct′ = −γβΔx in S′: the leading clock reads earlier. This resolves the Barn–Pole paradox without crushing the pole.',
        },
        {
          label: 'Relativistic Doppler & Velocity Addition',
          latex:
            '\\frac{f_{\\text{obs}}}{f_{\\text{emit}}} = \\sqrt{\\frac{1 + \\beta_{\\text{app}}}{1 - \\beta_{\\text{app}}}}, \\qquad u\' = \\frac{u - v}{1 - uv/c^2}',
          explanation:
            'Approaching clocks appear sped up by √((1+β)/(1−β)) and receding clocks slowed down; collinear velocities combine so relative speeds never exceed c.',
        },
      ],
      assumptions: [
        'Motion is restricted to 1+1D flat Minkowski spacetime (zero gravitational curvature) with c = 1 natural light-units (ly/yr, m, or light-seconds).',
        'In Twin Paradox "Hyperbolic (Rindler)" mode, launch, turnaround, and braking follow exact constant proper acceleration α, yielding smooth hyperbolic worldlines x(u) = (√(1 + (αu)²) − 1)/α.',
        'Barn doors are idealized as massless shutters flashing closed and open at ct = 0 in the Barn frame so no mechanical impulse is needed unless the pole overhangs.',
        'Atmospheric muons use the PDG rest lifetime τ₀ = 2.197 µs in a uniform monoenergetic vertical beam without ionization energy loss.',
      ],
      experiments: [
        {
          title: 'Where Did Earth’s Missing Years Go?',
          prompt:
            'In Twin Paradox (L = 4 ly, β = 0.80c), watch the violet Simultaneity Slice at turnaround, then switch Turnaround Kinematics from Instantaneous to Hyperbolic (Rindler).',
          takeaway:
            'At β = 0.80c (γ = 5/3), Twin B ages 6.0 yr while Twin A ages 10.0 yr. Outbound and inbound, B thinks A’s clock runs slow (1.8 yr each leg), leaving a 2βL = 6.4 yr gap. Switching to Rindler acceleration shows B’s plane of simultaneity sweeping smoothly across those 6.4 Earth years while B accelerates at the star—and counting the Doppler light pulses confirms both twins agree on 10 vs. 6 flashes!',
        },
        {
          title: 'How a 12.5 m Pole Fits in a 10 m Barn',
          prompt:
            'Open Barn & Pole at β = 0.80c. Watch ct = 0 in Barn Rest Frame S, then switch to Pole Rest Frame S′ and scrub ct′ across E_exit and E_rear.',
          takeaway:
            'In the Barn frame S, the pole contracts to 12.5 / (5/3) = 7.5 m and sits cleanly inside both simultaneously closed doors at ct = 0. In the Pole frame S′, the pole is 12.5 m and the barn is only 6.0 m—no paradox occurs because the exit door flashes shut and reopens at ct′ = −6.67 m before the nose arrives, while the rear door closes at ct′ = +6.67 m after the tail is inside!',
        },
        {
          title: 'Why Cosmic Muons Reach Sea Level',
          prompt:
            'Switch to Cosmic Muons (H = 15 km, β = 0.995c) and compare Earth Frame S against Muon Rest Frame S′.',
          takeaway:
            'Without relativity, a muon averages cτ₀ ≈ 0.66 km before decaying, so only ~10⁻⁸ % would survive 15 km. At 0.995c (γ ≈ 10), Earth observers see the muon’s lifetime dilated 10× (10.2 % survive), while in the muon’s own rest frame its lifetime is still 2.2 µs—instead, Earth’s atmosphere is contracted 10× to 1.50 km!',
        },
      ],
    },
  },
  {
    id: 'black-hole-geodesics',
    title: 'Black Hole Orbits, Photon Sphere & Gravitational Lensing',
    subtitle:
      'Exact Schwarzschild geodesics: apsidal precession, the innermost stable circular orbit (ISCO), horizon time freeze, and Einstein rings.',
    domain: 'relativity',
    level: 'University',
    status: 'ready',
    phase: 'Phase 9',
    tags: ['General Relativity', 'Schwarzschild Metric', 'Photon Sphere', 'Gravitational Lensing'],
    equationPreview:
      'V_{\\text{eff}}(r) = \\left(1 - \\frac{r_s}{r}\\right)\\!\\left(1 + \\frac{\\ell^2}{r^2}\\right), \\quad r_{\\text{ISCO}} = 3\\,r_s',
    summary:
      'Integrate timelike and null geodesics in curved Schwarzschild spacetime—compare GR rosette orbits with a Newtonian twin, plunge past the event horizon, and warp starlight into an Einstein ring.',
    component: lab(() => import('./black-hole-geodesics'), 'BlackHoleGeodesicsLab'),
    theory: {
      overview:
        'Around a non-rotating spherical mass M, Einstein’s vacuum field equations admit the exact Schwarzschild metric characterized by the Schwarzschild radius r_s = 2GM/c². Unlike Newtonian 1/r² gravity, where any angular momentum ℓ > 0 creates an impenetrable centrifugal barrier, General Relativity adds an attractive −ℓ²r_s/r³ term that causes elliptical orbits to precess, destroys stable circular orbits inside r_ISCO = 3r_s, traps light on an unstable photon sphere at 1.5r_s, and bends background starlight into lensed arcs and Einstein rings.',
      equations: [
        {
          label: 'Schwarzschild Metric',
          latex:
            'ds^2 = -\\left(1 - \\frac{r_s}{r}\\right)c^2 dt^2 + \\left(1 - \\frac{r_s}{r}\\right)^{-1} dr^2 + r^2\\,d\\phi^2',
          explanation:
            'Written in the equatorial plane (θ = π/2) with r_s = 2GM/c². Clocks at radius r tick slower than distant clocks by √(1 − r_s/r), while radial rulers stretch.',
        },
        {
          label: 'Timelike Effective Potential',
          latex:
            '\\left(\\frac{dr}{d\\tau}\\right)^2 + V_{\\text{eff}}(r) = \\tilde{E}^2, \\quad V_{\\text{eff}}(r) = \\left(1 - \\frac{r_s}{r}\\right)\\!\\left(1 + \\frac{\\ell^2}{r^2}\\right)',
          explanation:
            'Expanding V_eff yields 1 − r_s/r + ℓ²/r² − r_sℓ²/r³ (in r_s = 1 units). Below ℓ_ISCO = √3 r_s c, the barrier peak vanishes and every inward trajectory plunges into the horizon.',
        },
        {
          label: 'Photon Sphere & Black Hole Shadow',
          latex:
            'r_{\\text{ph}} = \\frac{3}{2}\\,r_s, \\qquad b_{\\text{crit}} = \\frac{3\\sqrt{3}}{2}\\,r_s \\approx 2.598\\,r_s',
          explanation:
            'Massless photons experience a potential peak at 1.5 r_s. Rays with impact parameter |b| < b_crit are captured, making the black hole’s apparent shadow 2.6× larger than its event horizon!',
        },
        {
          label: 'Light Deflection & Einstein Lens Equation',
          latex:
            '\\Delta\\phi_{\\text{weak}} = \\frac{4GM}{b c^2} = \\frac{2 r_s}{b}, \\qquad \\theta_{\\pm} = \\frac{1}{2}\\!\\left(\\beta \\pm \\sqrt{\\beta^2 + 4\\theta_E^2}\\right)',
          explanation:
            'Curved space + time bending doubles the Newtonian deflection angle. A background star at offset β splits into two magnified images θ_±, merging into a full Einstein ring at β = 0.',
        },
      ],
      assumptions: [
        'Spacetime is modeled by the static, uncharged, non-rotating (a = 0) vacuum Schwarzschild metric; test particles and photons have negligible self-gravity.',
        'Timelike geodesics are integrated with adaptive 4th-order Runge–Kutta directly in proper time τ for (r, φ, dr/dτ), which is nonsingular across r = r_s. The invariant Ẽ² − ((dr/dτ)² + V_eff) holds to ~10⁻¹⁵ on bound orbits (≤ 10⁻¹² at 4× speed). On near-horizon plunges, where V_eff steepens sharply, it drifts to ~10⁻⁹ before r_s at 1×, and more at higher speed because the step grows with playback speed.',
        'The Newtonian comparison twin starts at identical (r₀, dr/dτ, ℓ) under a pure −GM/r² force (missing only the relativistic −3r_sℓ²/(2r⁴) radial acceleration term).',
        'The Observer Sky panel evaluates the exact point-mass gravitational lens equation in units of the Einstein angular radius θ_E.',
      ],
      experiments: [
        {
          title: 'Rosette Precession & Crossing the ISCO Cliff',
          prompt:
            'Run Precessing Rosette with Newtonian Twin ON and compare the closed cyan ellipse against the indigo GR rosette. Then drag Angular Momentum ℓ below 1.73 (or click Sub-ISCO Plunge).',
          takeaway:
            'The −r_sℓ²/r³ term pulls the particle slightly harder near periapsis, rotating the orbit forward each revolution. Once ℓ drops below √3 ≈ 1.732, the minimum in V_eff(r) disappears completely: unlike Newtonian gravity, no stable orbit exists inside r_ISCO = 3 r_s!',
        },
        {
          title: 'Two Clocks at the Event Horizon',
          prompt:
            'Switch to Horizon Plunge (r₀ = 7 r_s) and watch Astronaut Clock r(τ) in green against Distant Observer Clock r(t) in coral, along with Beacon f_∞ / f_emit.',
          takeaway:
            'The astronaut crosses r = 1 r_s uneventfully and hits the central singularity in finite proper time τ = (π/2)r₀^(3/2) ≈ 29.1 r_s/c (~2.9 ms for a 10 M☉ black hole!). Yet to a distant observer, outgoing photons struggle out of the gravity well: r(t) freezes asymptotically at r_s and f_∞/f_emit redshifts smoothly to zero.',
        },
        {
          title: 'Skimming the Photon Sphere & Forming an Einstein Ring',
          prompt:
            'In Photon Sphere & Lensing, click "Skim Photon Sphere (2.60 r_s)" and slowly nudge Impact Parameter b across 2.598 r_s. Then drag the amber crosshair on the Observer Sky onto the black hole.',
          takeaway:
            'Just above b_crit = 2.598 r_s, photons whip a full 360° loop around r = 1.5 r_s before escaping; nudging b to 2.58 r_s tips them over the potential peak into the horizon. Dragging the background star to β = 0 stretches both lensed arcs until they join into a bright Einstein ring.',
        },
      ],
    },
  },
  {
    id: 'faraday-rlc',
    title: 'Faraday Induction, Lenz Braking & RLC Resonance',
    subtitle:
      'Motional EMF, eddy-current magnetic braking, superconducting levitation, AC/DC dynamos, and driven RLC phasors.',
    domain: 'electromagnetism',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 10',
    tags: ["Faraday's Law", "Lenz's Law", 'AC Generator', 'RLC Resonance'],
    equationPreview:
      '\\mathcal{E} = -N\\frac{d\\Phi_B}{dt}, \\qquad Z(\\omega) = \\sqrt{R^2 + \\left(\\omega L - \\frac{1}{\\omega C}\\right)^2}',
    summary:
      'Drop or hand-drag a dipole magnet through copper and superconducting coils, switch between AC slip rings and a DC split-ring commutator, and sweep a series RLC circuit through resonance.',
    component: lab(() => import('./faraday-rlc'), 'FaradayRlcLab'),
    theory: {
      overview:
        'Faraday’s law of induction reveals that a time-varying magnetic flux Φ_B generates a curling electric field and an electromotive force ℰ = −N dΦ_B/dt. By Lenz’s law, any induced current opposes the flux change that created it—converting mechanical work into electrical energy in power-plant generators, braking falling magnets without physical contact, levitating magnets above lossless superconductors, and producing sharp frequency-selective resonance when inductors pair with capacitors.',
      equations: [
        {
          label: "Faraday's Law & Dipole Flux Linkage",
          latex:
            '\\mathcal{E}_{\\text{mot}} = -N\\frac{d\\Phi_1}{dt} = -N\\frac{d\\Phi_1}{dz}v_z, \\qquad \\Phi_1(z) = \\frac{\\mu_0 m a^2}{2(a^2 + z^2)^{3/2}}',
          explanation:
            'Exact axial dipole flux through a circular turn of radius a via Stokes’ theorem on A_φ. Notice dΦ₁/dz = 0 right at z = 0: EMF vanishes at peak flux and flips sign as the magnet exits!',
        },
        {
          label: 'Reciprocity, Lenz Force & Energy Balance',
          latex:
            'L_c\\frac{dI}{dt} + R I = G(z)\\,v_z, \\qquad F_{\\text{mag},z} = -G(z)\\,I, \\qquad G(z) \\equiv -N\\frac{d\\Phi_1}{dz}',
          explanation:
            'Electromagnetic reciprocity guarantees G(z) governs both motional EMF and magnetic force, so d/dt(½Mv_z² + Mgz + ½L_cI²) = −I²R holds identically.',
        },
        {
          label: 'Rotating AC Dynamo & Counter-Torque',
          latex:
            '\\mathcal{E}(t) = N B_0 A \\omega \\sin(\\omega t), \\qquad \\tau_{\\text{mag}}(t) = \\frac{(N B_0 A)^2\\omega}{R_{\\text{load}}}\\sin^2(\\omega t)',
          explanation:
            'Peak voltage occurs when the loop plane is parallel to B (Φ_B = 0, fastest flux change), and mechanical input power τ_mag·ω equals electrical load power I²R_load at every instant.',
        },
        {
          label: 'Driven Series RLC Impedance & Quality Factor',
          latex:
            'Z(\\omega) = \\sqrt{R^2 + (X_L - X_C)^2}, \\quad f_0 = \\frac{1}{2\\pi\\sqrt{LC}}, \\quad Q = \\frac{1}{R}\\sqrt{\\frac{L}{C}}',
          explanation:
            'At f = f₀, inductive reactance X_L = ωL and capacitive reactance X_C = 1/(ωC) cancel out (Z = R, φ = 0°), magnifying peak capacitor and inductor voltages to Q·V₀!',
        },
      ],
      assumptions: [
        'In Lenz Magnet Drop, the neodymium cylinder is modeled as an on-axis point magnetic dipole m·ẑ coupled to a compact N-turn circular coil of radius a = 3.0 cm and self-inductance L_c = 1.75 μ₀ N² a.',
        'Adaptive-substep 4th-order Runge–Kutta resolves τ_L = L_c / R across all slider settings, conserving total mechanical + inductive + Joule energy to ≲ 3 × 10⁻⁹ J in flight (< 10⁻⁷ J including the floor impact). While you drag the magnet, the current is integrated along its actual path, so a superconducting coil traps flux exactly (L·I + NΦ is invariant).',
        'In AC / DC Generator, armature self-inductance is neglected relative to R_load so terminal current tracks V_out / R_load without inductive phase lag.',
        'In RLC Resonance, ideal linear R, L, and C elements are integrated directly in time (showing genuine transient ring-up alongside exact steady-state phasors).',
      ],
      experiments: [
        {
          title: 'Asymmetric Bipolar Pulse & Superconducting Levitation',
          prompt:
            'Watch the default Copper Coil drop (R = 0.35 Ω), toggle Open Switch to compare free fall, then click "Supercond (R=0)". You can also grab and hold the magnet inside the coil!',
          takeaway:
            'In copper, 56% of the magnet’s initial energy (79.2 mJ) turns into Joule heat and EMF flips sign through zero right at z = 0. Holding the magnet stationary inside the coil gives ℰ = 0 despite maximum flux! At R = 0 Ω, coil flux is trapped losslessly (L_c I + NΦ₁ = const), creating an elastic magnetic cushion that levitates the magnet indefinitely.',
        },
        {
          title: 'Why Peak Generator Voltage Happens at Zero Flux',
          prompt:
            'Switch to AC / DC Generator, pause near θ = 0° and θ = 90°, then toggle between AC Slip Rings and DC Split-Ring while doubling RPM.',
          takeaway:
            'At θ = 0° (normal parallel to B), flux linkage NΦ is maximal but momentarily flat, so V_out = 0 V. At θ = 90°, the coil slices perpendicularly across B lines at maximum rate, peaking V_out. A split-ring commutator reverses brush polarity every 180° to produce |sin ωt| pulsating DC, and doubling RPM quadruples average power!',
        },
        {
          title: 'Resonant Voltage Magnification (V_C = Q·V₀ > V_s)',
          prompt:
            'In RLC Resonance (V₀ = 10 V, f₀ = 251.6 Hz), sweep Driving Frequency f from 120 Hz to 600 Hz, then click "High-Q Ring-Up (Q ≈ 7.9)".',
          takeaway:
            'Below f₀, V_C dominates and current leads source voltage (φ < 0°); above f₀, V_L dominates and current lags (φ > 0°). Right at f₀ = 251.6 Hz, V_L and V_C are 180° out of phase and cancel in KVL—at R = 20 Ω (Q = 3.16) capacitor voltage reaches 31.6 V, and at R = 8 Ω (Q = 7.9) it rings up to ~79 V from a 10 V source!',
        },
      ],
    },
  },
  {
    id: 'electrostatics-poisson',
    title: 'Electrostatics, Conductors & 2D Poisson Solver',
    subtitle:
      'Live finite-volume ∇·(ε∇V) = −ρ/ε₀ field solver: equipotentials, dielectrics, method of images, and Faraday cages.',
    domain: 'electromagnetism',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 10',
    tags: ["Gauss's Law", 'Poisson PDE', 'Method of Images', 'Faraday Cage'],
    equationPreview:
      '\\nabla\\cdot(\\varepsilon_r\\nabla V) = -\\frac{\\rho}{\\varepsilon_0}, \\qquad \\mathbf{E} = -\\nabla V',
    summary:
      'Drag charges on a live 2D Poisson grid, polarize a parallel-plate capacitor with a dielectric slab, verify Method-of-Images surface charge on a grounded wall, and test Faraday-cage shielding.',
    component: lab(() => import('./electrostatics-poisson'), 'ElectrostaticsPoissonLab'),
    theory: {
      overview:
        'Static electric fields obey Gauss’s law ∇·(εE) = ρ_free and are curl-free (∇ × E = 0), allowing the entire vector field to be determined from a single scalar potential V via the elliptic Poisson equation ∇·(ε_r∇V) = −ρ_free/ε₀. Conductors enforce constant potential (E = 0 inside, E ⊥ surface outside), redistributing induced surface charge σ = −ε₀ ∂V/∂n to mirror external charges, shield interior cavities, and concentrate intense fields at sharp tips.',
      equations: [
        {
          label: "Gauss's Law & Variable-ε Poisson PDE",
          latex:
            '\\nabla\\cdot(\\varepsilon_0\\varepsilon_r\\nabla V) = -\\rho_{\\text{free}}, \\qquad \\mathbf{E} = -\\nabla V',
          explanation:
            'Electric field lines always point downhill in potential V and cross every equipotential contour at 90°. Across a dielectric interface, normal D_n = ε₀ε_r E_n is continuous.',
        },
        {
          label: '2D Method of Images (Grounded Wall)',
          latex:
            'V(x,y) = \\frac{\\lambda}{4\\pi\\varepsilon_0}\\ln\\!\\left(\\frac{(x + d)^2 + y^2}{(x - d)^2 + y^2}\\right), \\quad \\sigma(y) = -\\frac{\\lambda d}{\\pi(d^2 + y^2)}',
          explanation:
            'A line charge +λ at distance d from a grounded plane (V = 0) produces the exact same half-space field as a virtual image charge −λ at −d, inducing Lorentzian surface charge σ(y).',
        },
        {
          label: 'Electrostatic Energy & Dielectric Capacitance',
          latex:
            "U'_E = \\frac{1}{2}\\iint \\varepsilon_0\\varepsilon_r |\\nabla V|^2\\,dx\\,dy = \\frac{1}{2}C' V_0^2, \\qquad C'_{\\text{ideal}} = \\frac{\\varepsilon_0\\varepsilon_r L_p}{d}",
          explanation:
            'At fixed plate voltage V₀, inserting a dielectric (ε_r > 1) keeps the core electric field E = V₀/d unchanged while bound polarization draws extra free charge onto the plates, multiplying C′ and U′_E.',
        },
        {
          label: 'Conductor Shielding & Curvature Enhancement',
          latex:
            'V|_{\\partial\\Omega} = V_0 \\implies \\mathbf{E}_{\\text{cavity}} = \\mathbf{0}, \\qquad E_{\\text{surface}} = \\frac{\\sigma}{\\varepsilon_0}',
          explanation:
            'Uniqueness of Laplace’s equation forces V = const everywhere inside an empty closed conducting shell (Faraday cage), while exterior convex spikes crowd equipotentials and amplify E_tip.',
        },
      ],
      assumptions: [
        'Solves 2D planar electrostatics on a uniform 121 × 81 square grid (h = 2.5 cm, 3.0 m × 2.0 m domain), where point sources represent infinite line charges λ (nC/m) with logarithmic 2D Green’s functions.',
        'Uses Red–Black Successive Over-Relaxation (ω = 1.88) with harmonic-mean interface permittivities ε_f = 2ε_Aε_B/(ε_A + ε_B) for flux-conserving dielectric jumps.',
        'Free-charge and Method-of-Images scenarios apply exact open-space asymptotic Dirichlet potentials on the outer perimeter so finite-domain walls do not distort σ_PDE(y). On the 2.5 cm grid the peak σ error vs. analytical theory is 0.9% at the closest wall distance (d = 0.2 m), 0.5% at d = 0.25 m and below 0.15% for d ≥ 0.5 m.',
        'Capacitor and Shielding scenarios reside inside a grounded V = 0 lab enclosure, which realistically includes edge fringing and plate-to-enclosure stray capacitance.',
      ],
      experiments: [
        {
          title: 'Do Masses Follow Curved Electric Field Lines?',
          prompt:
            'In Dipole & Quadrupole, select Electric Dipole (+/−) and click "Launch Inertial Test Charge (+q_t)". Compare the yellow trajectory against the white E-field streamlines.',
          takeaway:
            'Electric field lines give the direction of acceleration (m r̈ = qE), NOT velocity! Starting from rest on a curved field line, inertia carries the test charge outward across field lines while conserving ½v² + (q/m)V to within ~0.03 J/kg (~0.2% on the 2.5 cm Poisson grid).',
        },
        {
          title: 'Verifying the Method of Images Against the PDE',
          prompt:
            'Open Method of Images and drag Distance From Wall d from 1.20 m down to 0.25 m while watching the σ(y) plot below the canvas.',
          takeaway:
            'Every electric field line bends to strike the grounded conductor at 90°, and the numerical normal derivative −ε₀ ∂V/∂x (solid cyan) sits right on top of the exact image-charge Lorentzian −λd/[π(d² + Δy²)] (dashed coral), sharpening dramatically as d shrinks!',
        },
        {
          title: 'Faraday Cage Shielding vs. Aperture Leakage & Sharp Tips',
          prompt:
            'In Faraday Cage & Rod, drag the external charge around the Closed Faraday Cage, switch to Slotted Cage, and finally select Sharp Lightning Rod vs. Smooth Dome.',
          takeaway:
            'Inside the closed grounded ring, induced outer charge cancels the external field completely (0.00% penetration!). Cutting a slot lets fringing lines bulge ~25% into the cavity, while the sharp lightning-rod apex crowds equipotentials to more than double the surface field of the smooth dome.',
        },
      ],
    },
  },
  {
    id: 'ising-model',
    title: '2D Ising Ferromagnet: Curie Phase Transition & Criticality',
    subtitle:
      'Metropolis vs. Wolff cluster Monte Carlo on a 128×128 lattice: Onsager’s exact T_c, fractal domains, and hysteresis.',
    domain: 'stat-mech',
    level: 'University',
    status: 'ready',
    phase: 'Phase 11',
    tags: ['Phase Transition', 'Monte Carlo', 'Onsager Solution', 'Hysteresis'],
    equationPreview:
      'H = -J\\sum_{\\langle i,j\\rangle} s_i s_j - h\\sum_i s_i, \\qquad T_c = \\frac{2J}{k_B\\ln(1+\\sqrt{2})}',
    summary:
      'Compare single-spin Metropolis and Wolff cluster Monte Carlo against Onsager’s exact 2D critical temperature, spontaneous magnetization, and internal energy, trace ferromagnetic hysteresis loops, and measure critical power-law spin correlations.',
    component: lab(() => import('./ising-model'), 'IsingModelLab'),
    theory: {
      overview:
        'The 2D Ising model is the cornerstone of statistical mechanics and universal critical phenomena: nearest-neighbor spins s_i ∈ {−1, +1} compete between exchange alignment (−J s_i s_j) and thermal entropy (k_B T). Below Onsager’s exact Curie temperature k_B T_c / J = 2 / ln(1 + √2) ≈ 2.269, Z₂ spin-flip symmetry breaks spontaneously into ordered magnetic domains; right at T_c, correlation length diverges, fractal clusters span every length scale, and correlations decay algebraically as r^(−1/4).',
      equations: [
        {
          label: 'Ising Hamiltonian & Boltzmann Weight',
          latex:
            'H = -J\\sum_{\\langle i,j\\rangle} s_i s_j - h\\sum_{i=1}^N s_i, \\qquad P(\\{s\\}) = \\frac{e^{-H / k_B T}}{Z}',
          explanation:
            'J > 0 favors ferromagnetic alignment; J < 0 favors an antiferromagnetic Néel checkerboard; external field h tilts the energy landscape toward sign(h).',
        },
        {
          label: 'Onsager Critical Point & Yang Magnetization',
          latex:
            '\\frac{k_B T_c}{|J|} = \\frac{2}{\\ln(1 + \\sqrt{2})} \\approx 2.269, \\qquad m_0(T) = \\left[1 - \\sinh^{-4}\\!\\left(\\frac{2|J|}{k_B T}\\right)\\right]^{1/8}',
          explanation:
            'Exact spontaneous magnetization for T < T_c at h = 0 (critical exponent β = 1/8, much steeper than mean-field β = 1/2!).',
        },
        {
          label: 'Metropolis vs. Wolff Cluster Acceptance',
          latex:
            'P_{\\text{Met}}(\\Delta E) = \\min\\!\\left(1, e^{-\\Delta E / k_B T}\\right), \\qquad p_{\\text{Wolff}} = 1 - e^{-2|J| / k_B T}',
          explanation:
            'Single-spin flips suffer critical slowing down near T_c (τ ∝ ξ^2.17), whereas Wolff grows and flips whole correlated clusters of size |C| with bond probability 1 − e^(−2β|J|).',
        },
        {
          label: 'Critical Spin–Spin Correlation Decay',
          latex:
            'G(r) = \\langle s_{\\mathbf{0}}\\,s_{\\mathbf{r}}\\rangle \\sim \\begin{cases} m_0^2 + c\\,e^{-r/\\xi}, & T \\neq T_c \\\\ r^{-\\eta}\\;(\\eta = 1/4), & T = T_c \\end{cases}',
          explanation:
            'Away from T_c, fluctuations decay exponentially over correlation length ξ; right at T_c, ξ → ∞ leaves scale-invariant power-law correlations r^(−1/4).',
        },
      ],
      assumptions: [
        'Simulates an L × L = 128 × 128 periodic torus (N = 16,384 spins) in dimensionless units |J| = 1, k_B = 1 using two-sublattice checkerboard Metropolis or true O(N)-per-sweep Wolff cluster updates. At h = 0, exact Z₂ spin-flip symmetry locks the majority order sign ≥ 0 after Wolff sweeps so percolating flips never strobe the display.',
        'Because L = 128 is finite, spontaneous magnetization at T = T_c does not vanish sharply to zero—on a periodic square torus it exhibits exact finite-size scaling ⟨|m|⟩_{T_c}(L) ≈ 1.017 L^(−1/8) ≈ 0.55, while internal energy u(T_c) already matches Onsager’s −√2 ≈ −1.414 within ~0.5%.',
        'Magnetic Hysteresis deliberately uses local Metropolis single-spin updates so metastable superheated states, droplet nucleation, and coercive fields emerge physically (non-local cluster flips bypass kinetic barriers).',
        'Specific heat c_V(T) on the reference curve is evaluated from Onsager’s exact elliptic-integral energy u(T) and rounded over the Ferdinand–Fisher finite-size window |T − T_c|/T_c ~ 0.45/L (peaking at 2.49 k_B for L = 128).',
      ],
      experiments: [
        {
          title: 'Critical Opalescence & Beating Critical Slowing Down',
          prompt:
            'Click "Critical T_c (2.269)" in Curie Phase Transition and compare Wolff Cluster against Metropolis Spin. Then step through T = 1.45, 1.80, 2.10, 2.60, and 3.40 clicking "Record (T, ⟨|m|⟩) Point".',
          takeaway:
            'At T_c = 2.269, islands within islands appear at every scale! Under Metropolis, big domains barely creep (critical slowing down), whereas Wolff flips whole fractal clusters (tinted violet) in one step. Recorded ⟨|m|⟩ and ⟨u⟩ points track Yang and Onsager’s exact curves across the transition, with finite-size rounding ⟨|m|⟩ ≈ 0.55 right at T_c.',
        },
        {
          title: 'Ferromagnetic Hysteresis Below vs. Above T_c',
          prompt:
            'Switch to Magnetic Hysteresis (T = 1.65 < T_c) and watch a full m(h) loop form as external field h cycles. Then drag Temperature above 2.60 (> T_c) and click Clear Loop.',
          takeaway:
            'Below T_c, an all-down magnet resists a rising +h field until supercritical +1 droplets nucleate and trigger an avalanche—producing remanent magnetization m(0) ≠ 0 and coercive field h_c > 0. Above T_c, thermal agitation destroys domain wall tension, collapsing the loop into a reversible single-valued paramagnetic curve!',
        },
        {
          title: 'Domain Coarsening & Power-Law Correlations',
          prompt:
            'In Correlations & Quench, click "Quench T = ∞ → 1.35" and watch Domain Scale ξ_dom and G(r) grow, then click "Equilibrate at T_c". You can also paint a −1 droplet inside an ordered +1 sea!',
          takeaway:
            'Quenching from disorder below T_c forms a labyrinth of domains whose curved walls straighten by surface tension (ξ_dom grows with time and G(r) plateaus toward m₀²). At T_c, the time-averaged cyan G(r) follows the dashed r^(−1/4) power law at short range (within ~3% out to r ≈ 4), then bends above it (+10% by r = 16) because correlations wrap around the periodic 128-site lattice.',
        },
      ],
    },
  },
  {
    id: 'orbital-mechanics',
    title: 'Orbital Mechanics: Kepler Orbits, Transfers & Lagrange Points',
    subtitle:
      'Exact two-body orbits, Hohmann transfers with real launch windows, and the restricted three-body problem: Trojans, horseshoes and a Jupiter slingshot.',
    domain: 'relativity',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 12',
    tags: ['Kepler’s Laws', 'Hohmann Transfer', 'Lagrange Points', 'Gravity Assist'],
    equationPreview:
      'v^2 = GM\\left(\\frac{2}{r} - \\frac{1}{a}\\right), \\quad T^2 = \\frac{4\\pi^2}{GM}\\,a^3',
    summary:
      'Launch planets and comets around the Sun and verify all three of Kepler’s laws, fly a Hohmann transfer to Mars or Jupiter through a real launch window, and explore Lagrange points, Trojan asteroids and a gravity assist in the circular restricted three-body problem.',
    component: lab(() => import('./orbital-mechanics'), 'OrbitalMechanicsLab'),
    theory: {
      overview:
        'Newton’s inverse-square gravity makes every two-body orbit a conic section with the Sun at one focus: a circle, ellipse, parabola or hyperbola, depending on whether the orbital energy ε = v²/2 − GM/r is negative or not. Conservation of angular momentum gives Kepler’s second law (equal areas in equal times), and the energy fixes the semi-major axis, which gives the third law T² ∝ a³. Spacecraft change orbits with short engine burns; the cheapest way between two circular orbits is the half-ellipse Hohmann transfer, which only works when the target planet is in the right place at launch. Add a second massive body and the motion is no longer solvable in closed form: in the frame rotating with the two primaries, five Lagrange points balance gravity against the centrifugal force, and the Jacobi constant replaces energy as the conserved quantity.',
      equations: [
        {
          label: 'Vis-Viva & Kepler’s Third Law',
          latex:
            'v^2 = GM\\left(\\frac{2}{r} - \\frac{1}{a}\\right), \\qquad T^2 = \\frac{4\\pi^2}{GM}\\,a^3',
          explanation:
            'Speed at distance r depends only on the semi-major axis a. In AU, years and solar masses GM_sun = 4π² AU³/yr², so T² = a³ exactly: Earth has a = 1 AU and T = 1 yr. An object launched sideways at k = v₀/v_circ escapes (ε ≥ 0) once k ≥ √2.',
        },
        {
          label: 'Equal Areas & the Runge–Lenz Vector',
          latex:
            '\\frac{dA}{dt} = \\frac{h}{2} = \\text{const}, \\qquad \\vec{A} = \\vec{v} \\times \\vec{h} - GM\\,\\hat{r}, \\quad e = \\frac{|\\vec{A}|}{GM}',
          explanation:
            'The specific angular momentum h = r × v is conserved, so the line from the Sun sweeps equal areas in equal times. The Runge–Lenz vector is also conserved for a pure 1/r² force: it points at perihelion, so Newtonian orbits never precess.',
        },
        {
          label: 'Hohmann Transfer',
          latex:
            '\\Delta v_1 = \\sqrt{\\tfrac{GM}{r_1}}\\left(\\sqrt{\\tfrac{2r_2}{r_1 + r_2}} - 1\\right), \\quad \\Delta v_2 = \\sqrt{\\tfrac{GM}{r_2}}\\left(1 - \\sqrt{\\tfrac{2r_1}{r_1 + r_2}}\\right), \\quad t_H = \\pi\\sqrt{\\tfrac{(r_1 + r_2)^3}{8GM}}',
          explanation:
            'Burn 1 puts the craft on an ellipse touching both orbits; burn 2 circularizes at the far side after half an orbit. The target must lead Earth by φ = π − n₂ t_H at launch (n₂ is its angular speed), and that geometry repeats once per synodic period.',
        },
        {
          label: 'Restricted Three-Body Problem (Rotating Frame)',
          latex:
            '\\ddot{x} - 2\\dot{y} = \\frac{\\partial \\Omega}{\\partial x}, \\quad \\ddot{y} + 2\\dot{x} = \\frac{\\partial \\Omega}{\\partial y}, \\quad \\Omega = \\frac{x^2 + y^2}{2} + \\frac{1-\\mu}{r_1} + \\frac{\\mu}{r_2}, \\quad C = 2\\Omega - v^2',
          explanation:
            'Units: separation 1, total mass 1, one orbit = 2π. The Coriolis terms −2ẏ and +2ẋ and the centrifugal term in Ω create five equilibria. The Jacobi constant C is conserved and confines motion to the region 2Ω ≥ C. L4 and L5 are stable only when μ < μ_c = (1 − √(23/27))/2 ≈ 0.0385 (Routh’s criterion).',
        },
      ],
      assumptions: [
        'Kepler’s Laws and Hohmann Transfer treat the Sun as a fixed point mass with GM = 4π² AU³/yr² and ignore the planets’ own mass, so T² = a³ holds exactly. Orbits are propagated with the exact universal-variable (Stumpff-function) solution of the two-body problem, so energy, angular momentum and the Runge–Lenz direction stay constant to round-off (~10⁻¹³ relative over 10 orbits).',
        'Hohmann transfers use circular, coplanar planetary orbits and instantaneous burns, and only the Sun’s gravity: Δv is the change in heliocentric velocity. A real mission also has to climb out of Earth’s gravity and be captured at the target, which adds to these numbers.',
        'The three-body scenarios use the circular restricted problem: two primaries on circular orbits and massless test particles. Trajectories are integrated with adaptive Dormand–Prince 5(4) steps (tolerance 10⁻¹¹); the Jacobi constant drifts by ~10⁻¹¹ on stable runs and up to ~10⁻⁸ on unstable or close-encounter runs, as the drift card shows.',
        'The slingshot is set up at closest approach (0.006 Jupiter orbit radii ≈ 4.7 million km, about 65 Jupiter radii, passing behind Jupiter) and integrated backwards using the CR3BP’s time-reversal symmetry, so the forward run reproduces that encounter. Jupiter’s orbit is treated as circular, so the Sun–Jupiter Jacobi constant (Tisserand parameter) is exactly conserved.',
      ],
      experiments: [
        {
          title: 'Kepler’s Three Laws',
          prompt:
            'In Kepler’s Laws, run the Mercury preset, then the Comet (e = 0.90). Watch the shaded sectors and the speed curve below. Then try different r₀ and k and read the Period card, and push k to √2.',
          takeaway:
            'Every shaded sector takes T/12 and has the same area (dA/dt = h/2), so the comet races through perihelion: at e = 0.90 it moves (1 + e)/(1 − e) = 19 times faster there than at aphelion. Every bound orbit gives T²/a³ = 1.0000 yr²/AU³, the same line the real planets follow on the right. At k = √2 the orbit opens into a parabola and never returns.',
        },
        {
          title: 'Launch Windows to Mars',
          prompt:
            'In Hohmann Transfer, let auto-launch fly Earth → Mars. Then turn auto-launch off, press Reset, and fire Launch Now well before the window. Compare Venus and Jupiter.',
          takeaway:
            'Earth → Mars costs Δv₁ = 2.95 + Δv₂ = 2.65 km/s and takes 259 days, and Mars must lead Earth by 44.3° at launch; the geometry repeats every 780 days (the synodic period). Launch early and the craft still reaches Mars’s orbit after 259 days, but Mars isn’t there. Jupiter needs 8.79 + 5.64 km/s and 998 days; Venus needs two retrograde burns (−2.50, −2.71 km/s) with Venus 54° behind Earth.',
        },
        {
          title: 'Lagrange Points, Trojans & a Slingshot',
          prompt:
            'In Three-Body, watch the Jupiter Trojans in the rotating frame, then drag log₁₀ μ past −1.41. Try Horseshoe Orbits and the L1 Saddle. Finally run Jupiter Slingshot in the inertial frame and watch the plot.',
          takeaway:
            'Below Routh’s limit μ_c = 0.0385 the Trojans trace tadpole loops around L4 (all 28 stay for Sun–Jupiter and Earth–Moon); above it the swarm scatters within a few orbits. Horseshoe orbits sweep from 22° to 338° around the orbit and turn back without nearing the planet, and a particle balanced at L1 falls away within about half an orbit. In the slingshot, passing behind Jupiter raises the craft’s heliocentric orbit from a = 4.1 AU to 13.5 AU, while ε − h = −C/2 stays fixed: the energy comes from Jupiter’s orbital motion.',
        },
      ],
    },
  },
  {
    id: 'geometric-optics',
    title: 'Geometric Optics: Lenses, Mirrors, Dispersion & Fibre Optics',
    subtitle:
      'Exact ray tracing with Snell’s law and the Fresnel equations: image formation and aberrations, prisms and rainbows from real dispersion data, and light guided by total internal reflection.',
    domain: 'waves',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 13',
    tags: ['Thin Lens Equation', 'Snell & TIR', 'Dispersion & Rainbows', 'Optical Fibres'],
    equationPreview: '\\frac{1}{d_o} + \\frac{1}{d_i} = \\frac{1}{f}, \\quad n_1\\sin\\theta_1 = n_2\\sin\\theta_2',
    summary:
      'Drag an object in front of lenses and mirrors and watch real and virtual images form, then switch to real glass to see spherical and chromatic aberration. Split white light with prisms and raindrops using measured glass and water data, and guide laser light down step- and graded-index fibres.',
    component: lab(() => import('./geometric-optics'), 'GeometricOpticsLab'),
    theory: {
      overview:
        'When the wavelength of light is tiny compared with the objects it meets, light travels along rays that bend only at boundaries between media. Every ray here is traced exactly: Snell’s law in vector form at each surface, the Fresnel equations for how much light reflects, and total internal reflection when light inside a denser medium meets the boundary beyond the critical angle. The thin-lens and mirror equations are the paraxial (small-angle) limit of this exact tracing, so the lab can show both the textbook prediction and what a real spherical lens or mirror does. Refractive indices come from published Sellmeier fits, so dispersion (n depending on wavelength) is real: it spreads white light into a spectrum in a prism, makes rainbows in raindrops, gives real lenses colour fringes, and in optical fibres the different ray angles arrive at different times.',
      equations: [
        {
          label: 'Snell’s Law, Fresnel & TIR',
          latex:
            '\\begin{gathered} n_1\\sin\\theta_1 = n_2\\sin\\theta_2, \\qquad r_s = \\frac{n_1\\cos\\theta_1 - n_2\\cos\\theta_2}{n_1\\cos\\theta_1 + n_2\\cos\\theta_2} \\\\ \\sin\\theta_c = \\frac{n_2}{n_1}, \\qquad \\tan\\theta_B = \\frac{n_2}{n_1} \\end{gathered}',
          explanation:
            'Light bends toward the normal entering a denser medium. The Fresnel amplitudes r_s and r_p (with n₁ and n₂ swapped in the cosine terms) give the reflected fraction R = r²: 4 % at normal incidence on glass, R_p = 0 at Brewster’s angle, and R = 1 beyond the critical angle θ_c (total internal reflection).',
        },
        {
          label: 'Thin Lens, Mirror & Lensmaker Equations',
          latex:
            '\\begin{gathered} \\frac{1}{d_o} + \\frac{1}{d_i} = \\frac{1}{f}, \\qquad m = -\\frac{d_i}{d_o}, \\qquad f_{\\text{mirror}} = \\frac{R}{2} \\\\ \\frac{1}{f} = (n-1)\\left[\\frac{1}{R_1} - \\frac{1}{R_2} + \\frac{(n-1)t}{nR_1R_2}\\right] \\end{gathered}',
          explanation:
            'd_i > 0 is a real image (light really converges there); d_i < 0 is virtual (rays only appear to come from it). Negative m means inverted. The lensmaker formula sets the curvature of the real BK7 lens for each f; because n depends on λ, f does too (chromatic aberration), while a mirror’s f = R/2 does not.',
        },
        {
          label: 'Dispersion, Prisms & the Rainbow',
          latex:
            '\\begin{gathered} n^2(\\lambda) = 1 + \\sum_i \\frac{B_i\\lambda^2}{\\lambda^2 - C_i}, \\qquad \\delta_{\\min} = 2\\arcsin\\!\\left(n\\sin\\tfrac{A}{2}\\right) - A \\\\ D = 2(\\theta_i - \\theta_t) + k(\\pi - 2\\theta_t) \\end{gathered}',
          explanation:
            'The Sellmeier equation gives n(λ) for real glass and water. A prism deviates each colour by δ, smallest when the ray crosses symmetrically. In a raindrop a ray with k internal reflections turns through D; D is stationary at cos²θ_i = (n² − 1)/(k(k + 2)), so light piles up there: 42° from the antisolar point for k = 1 and 51° for k = 2.',
        },
        {
          label: 'Fibre Acceptance & Modal Dispersion',
          latex:
            '\\begin{gathered} \\text{NA} = \\sin\\theta_a = \\sqrt{n_1^2 - n_2^2} \\\\ \\Delta t_{\\text{step}} = \\frac{n_1 L}{c}\\left(\\frac{n_1}{n_2} - 1\\right), \\qquad \\Delta t_{\\text{graded}} \\approx \\frac{n_1 L \\Delta^2}{2c} \\end{gathered}',
          explanation:
            'Rays launched inside the acceptance cone hit the core wall beyond θ_c and are trapped by TIR. Steep rays travel further, so a short pulse spreads by Δt in a step-index fibre. A parabolic graded-index core (Δ = NA²/2n₁²) bends rays back smoothly and lets the outer, longer paths run in lower-index glass where light is faster, cutting the spread by a factor of about Δ/2.',
        },
      ],
      assumptions: [
        'Pure ray optics in 2D (the meridional plane): no diffraction, interference or polarization rotation. Wavefronts are drawn as surfaces of equal optical path Σn·ds (Malus–Dupin), so they stay perpendicular to the rays and bunch up inside glass.',
        'Every surface is traced exactly with the vector form of Snell’s law and the Fresnel equations (unpolarized light carries (R_s + R_p)/2). Only the main branch is followed: transmitted at lens and prism surfaces, reflected inside raindrops and fibres. Faint ghost reflections are dropped, but their intensity loss is kept.',
        'Indices: Schott Sellmeier fits for N-BK7, F2 and N-SF11, Malitson (1965) for fused silica, Szczurowski (2013) for PMMA, Peter (1923) for diamond and Daimon & Masumura (2007) for water at 20 °C (divided by n_air = 1.000277 so that, like the glass data, it is relative to air). Air is taken as n = 1.',
        '“Ideal” elements are perfect thin lenses and mirrors: the ray slope changes by −y/f, so every ray from an object point meets at the thin-lens image, and the optical path is set by Fermat’s principle. The ideal lens is BK7, so its f still varies with colour. “Real” lenses are equi-convex or equi-concave BK7 singlets whose exact thick-lens focal length equals f at 587.6 nm. Their clear aperture is capped at 0.96 R, beyond which edge rays would undergo TIR. With a fast lens (f/1.7 by default), spherical aberration, and for off-axis points oblique astigmatism (in 2D the tangential focus is shown), move the best focus away from the thin-lens prediction. That is what real singlets do.',
        'Fibres are shown in units of the core radius a, with meridional rays only (no skew rays), so the acceptance angle is exactly arcsin NA. Light that refracts into the cladding is lost (absorbed by the jacket). The graded-index core has n²(r) = n₁²(1 − 2Δr²/a²), solved in closed form (sinusoidal rays, exact optical path). Material dispersion and single-mode (wave-guide) effects are ignored, so the pulse spreading shown is modal dispersion only.',
      ],
      experiments: [
        {
          title: 'Real, Virtual & Inverted Images',
          prompt:
            'In Lenses & Mirrors, start with Camera and drag the green object toward the lens: past 2F, through F and inside F. Watch the image, the m card and the dᵢ(dₒ) curve. Then try Diverging Lens and the two mirror presets.',
          takeaway:
            'Beyond 2F the image is real, inverted and smaller (camera: dₒ = 30 cm gives dᵢ = 15 cm and m = −0.5). Between F and 2F it is real, inverted and bigger (projector). At F the rays leave parallel and the image runs off to infinity, and inside F the rays diverge from a virtual, upright, enlarged image (magnifier). Diverging lenses and convex mirrors only ever make small, upright, virtual images, which is why security mirrors are convex.',
        },
        {
          title: 'Aberrations: Why Telescopes Use Parabolic Mirrors',
          prompt:
            'Choose a Converging Lens with Parallel Beam, set f = 20 cm and the aperture to 14 cm, and switch to Real BK7 Glass. Turn on White Light. Then switch to a Concave Mirror and compare Spherical with Parabolic.',
          takeaway:
            'Edge rays of a real spherical lens focus too close (f = 20 cm, D = 14 cm: marginal focus 4.5 cm short of the paraxial one), and blue focuses shorter than red (f_C − f_F ≈ f/V = f/64). A spherical mirror has a much smaller error (0.3 cm) and no colour error at all, and a parabolic mirror brings every parallel ray to one point: the longitudinal-aberration curve goes flat.',
        },
        {
          title: 'Critical Angles: Rainbows, Diamonds & Fibres',
          prompt:
            'In Refraction & Dispersion choose TIR (Water → Air) and sweep θ₁ through 48.6°, then try Diamond Sparkle. Open Raindrop and press Go to Rainbow Ray. Finally, in Fibre Optics, push the launch angle past the acceptance cone and compare Step-Index with Graded-Index pulses.',
          takeaway:
            'Past θ_c = 48.6° (water) or 24.4° (diamond) the reflection becomes total: diamond traps light after only a small tilt, which is why it sparkles. In the drop, rays near b = 0.86 R all leave near 42° (red 42.5°, violet 40.7°): that pile-up is the rainbow. In a plastic fibre (NA = 0.5) rays outside ±30° leak out at every bounce, and a pulse filling the cone spreads by 305 ns per km. A graded-index core with the same NA spreads it by only 8.8 ns.',
        },
      ],
    },
  },
  {
    id: 'bernoulli-flow',
    title: 'Bernoulli & Pipe Flow: Venturi Meters, Draining Tanks & Viscous Losses',
    subtitle:
      'Continuity and Bernoulli in a Venturi or orifice meter with real ISO 5167 coefficients, Torricelli jets and the 10 m siphon limit, and Reynolds’ experiment with Poiseuille flow and the Moody chart.',
    domain: 'fluids',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 13',
    tags: ['Bernoulli', 'Venturi Meter', 'Torricelli', 'Reynolds & Moody'],
    equationPreview: 'p + \\tfrac{1}{2}\\rho v^2 + \\rho g z = \\text{const}, \\quad A_1 v_1 = A_2 v_2',
    summary:
      'Squeeze water through a Venturi throat and watch the piezometer tubes and energy line respond, compare a Venturi with an orifice plate, drive the throat into cavitation, drain a tank through holes and a siphon, and inject dye to see laminar flow turn turbulent.',
    component: lab(() => import('./bernoulli-flow'), 'BernoulliFlowLab'),
    theory: {
      overview:
        'For a steady, incompressible flow, mass conservation fixes the speed: wherever a pipe narrows, the same volume per second has to pass through a smaller area, so the fluid speeds up. Bernoulli’s equation is energy conservation per unit volume along a streamline: pressure, kinetic energy and height trade off, so fast flow means low pressure. Engineers use this to measure flow with Venturi and orifice meters, and it explains why a tank empties like a falling stone (Torricelli) and why a siphon cannot lift water much more than 10 m. Real fluids are viscous, though. Friction turns mechanical energy into heat, so the energy line slopes down, and whether a pipe flow is smooth (laminar) or chaotic (turbulent) is set by the Reynolds number.',
      equations: [
        {
          label: 'Continuity & Bernoulli',
          latex:
            '\\begin{gathered} Q = A_1 v_1 = A_2 v_2 \\\\ \\frac{p_1}{\\rho g} + \\frac{v_1^2}{2g} + z_1 = \\frac{p_2}{\\rho g} + \\frac{v_2^2}{2g} + z_2 + h_L \\end{gathered}',
          explanation:
            'Each term is a head (energy per unit weight, in metres): pressure head, velocity head and elevation. Piezometer tubes rise to the hydraulic grade line p/ρg + z; a Pitot tube facing the flow also picks up v²/2g and rises to the energy line. The head loss h_L is zero for ideal flow and grows with friction and sudden expansions.',
        },
        {
          label: 'Flow Meters (ISO 5167)',
          latex:
            '\\begin{gathered} Q = \\frac{C\\,A_2}{\\sqrt{1-\\beta^4}}\\sqrt{\\frac{2\\,\\Delta p}{\\rho}}, \\qquad \\beta = \\frac{D_2}{D_1} \\\\ \\frac{\\Delta\\varpi}{\\Delta p} = \\frac{\\sqrt{1-\\beta^4(1-C^2)} - C\\beta^2}{\\sqrt{1-\\beta^4(1-C^2)} + C\\beta^2} \\;\\; \\text{(orifice)} \\end{gathered}',
          explanation:
            'The discharge coefficient C corrects ideal Bernoulli: about 0.984 for a cast Venturi but only about 0.61 for an orifice plate (Reader-Harris/Gallagher equation), because the jet contracts to a vena contracta. Most of the orifice pressure drop is never recovered (the Borda–Carnot loss Δϖ), whereas a Venturi’s gentle diffuser gives most of it back.',
        },
        {
          label: 'Torricelli & the Siphon',
          latex:
            '\\begin{gathered} v = C_v\\sqrt{2g\\,(h - z)}, \\qquad A_T\\frac{dh}{dt} = -C_d\\,a\\sqrt{2g\\,(h - z)} \\\\ p_{\\text{crest}} = p_{\\text{atm}} - \\rho g\\,(z_c - h) - \\tfrac{1}{2}\\rho v^2 \\ge p_{\\text{vap}} \\end{gathered}',
          explanation:
            'Water leaves a hole as fast as if it had fallen freely from the surface. With C_d = C_v C_c ≈ 0.61 for a sharp hole, √(h − z) falls linearly in time, so the tank slows as it empties. In a siphon the crest pressure drops below atmospheric. For an ideal siphon p_crest = p_atm − ρg(z_c − z_out), so the crest can be at most about 10.1 m above the outlet before water boils at room temperature (vapour lock).',
        },
        {
          label: 'Reynolds Number, Poiseuille & Darcy–Weisbach',
          latex:
            '\\begin{gathered} \\text{Re} = \\frac{\\rho V D}{\\mu}, \\qquad \\frac{\\Delta p}{L} = f\\,\\frac{\\rho V^2}{2D} \\\\ f = \\frac{64}{\\text{Re}} \\;(\\text{laminar}), \\qquad \\frac{1}{\\sqrt f} = -2\\log_{10}\\!\\left(\\frac{\\varepsilon}{3.7D} + \\frac{2.51}{\\text{Re}\\sqrt f}\\right) \\end{gathered}',
          explanation:
            'Below Re ≈ 2300 the flow is laminar, with a parabolic profile (centre-line speed 2V) and the exact Hagen–Poiseuille drop Δp = 8μLQ/πR⁴. Above about 4000 it is turbulent: the profile is blunt and the friction factor follows the Colebrook equation, which depends on the wall roughness ε. In between, the flow switches back and forth in turbulent puffs.',
        },
      ],
      assumptions: [
        'Water at 20 °C (ρ = 998.2 kg/m³, μ = 1.002 mPa·s, vapour pressure 2.34 kPa) and steady, incompressible flow. The meter model is one-dimensional: one speed per cross-section, uniform across it. Tracer particles move in slow motion (the inlet shown at 0.22 m/s), but their speed ratios follow continuity exactly.',
        'Real Venturi: as-cast ISO 5167-4 discharge coefficient C = 0.984 (ISO range 2·10⁵ ≤ Re ≤ 2·10⁶), a 21° convergent, and a 7° diffuser with Gibson’s loss coefficient 0.14 on (v_throat − v₂)²/2g. Pipe friction uses Darcy–Weisbach with Colebrook for commercial steel (ε = 45 μm). The ideal model treats either meter by Bernoulli alone: C = 1, no jet contraction and no losses.',
        'Orifice plate: Reader-Harris/Gallagher C for corner taps (ISO 5167-2, nominally Re ≥ 5000). The vena contracta (taken 0.5 D downstream) follows from C, and the Borda–Carnot loss from it reproduces the ISO permanent-loss formula. The pressure recovery up to 6 D is drawn as a smooth curve. Once any station reaches water’s vapour pressure (2.34 kPa abs), vapour cavities form and choke the delivered flow at Q_max = Q_cav (holding minimum pressure at p_vap rather than unphysical liquid tension; two-phase cavity collapse downstream is not modelled).',
        'Tanks drain quasi-steadily (the tank area is much larger than the hole), with C_v = 0.98 and C_c = 0.62 for a sharp hole, and are integrated with RK4 (exact for one hole). Jets fly as projectiles without air drag. The siphon has entrance (K = 0.5) and two bend (K = 0.3) losses plus friction in a smooth tube, and fails when the crest reaches vapour pressure.',
        'Viscous scenario: fully developed flow in a straight round pipe. Laminar friction is exact. Turbulent friction follows Colebrook, and the mean turbulent profile is a power law with n = 1/√f. Between Re 2300 and 4000, f is interpolated and the dye shows random puffs. The dye’s turbulent mixing is drawn with an illustrative random-walk model, not a turbulence simulation.',
      ],
      experiments: [
        {
          title: 'Fast Flow, Low Pressure',
          prompt:
            'In Venturi & Orifice Meters, start with the Venturi Meter preset and watch the piezometer at the throat. Switch to Ideal Bernoulli, then to Orifice Plate. Finally raise Q until the throat cavitates.',
          takeaway:
            'At 10 L/s in a 100 mm pipe, the 50 mm throat speeds the water from 1.27 to 5.09 m/s, and the throat column drops 1.24 m (12.1 kPa) in the ideal case. The real Venturi reads 12.5 kPa (C = 0.984) and loses only about 9 % of it for good. The orifice reads 33 kPa for the same flow (C = 0.606) but never recovers 73 % of it. Near 31.9 L/s in the Venturi (19.7 L/s for the orifice plate), the throat reaches vapour pressure (2.34 kPa abs): vapour cavities form and choke the delivered flow.',
        },
        {
          title: 'Which Jet Goes Farthest?',
          prompt:
            'In Draining Tank & Siphon, run Three Jets (on the floor), then Three Jets on a Stand, and watch the landing marks. Then try Draining Through One Hole and watch the h(t) curve.',
          takeaway:
            'On the floor, the hole at half the water depth wins: range = 2√(z(h − z)), so 0.92, 1.10 and 0.92 m, with the top and bottom jets landing together. On a 0.8 m stand the lowest hole wins (1.89 m), because it is both fastest and highest above the ground. A 12 mm sharp hole empties a 0.5 m tank from 1 m in about 21 minutes, and the level falls more slowly as the head shrinks.',
        },
        {
          title: 'Reynolds’ Dye Experiment',
          prompt:
            'In Viscous Pipe Flow, compare Reynolds: Laminar Dye with Reynolds: Turbulent Dye, then slide V slowly through Re = 2300–4000. Compare Glycerol in a Straw, the Garden Hose and the Air Duct on the Moody chart.',
          takeaway:
            'At Re ≈ 1250 the dye stays a thin straight thread and f = 64/Re. Past about 4000 it smears across the whole pipe within a few diameters: turbulence mixes far faster than molecular diffusion. Turbulent friction grows faster with speed: doubling V raises Δp by about 3.4× in the hose, against exactly 2× in laminar flow. Syrupy glycerol in a straw stays laminar (Re ≈ 0.3) and needs 63 kPa per metre to flow.',
        },
      ],
    },
  },
  {
    id: 'coupled-oscillators',
    title: 'Coupled Oscillators, Resonance & Tuned Mass Dampers',
    subtitle:
      'Normal modes and beats in spring-coupled pendulums, resonance curves and phase lag of a driven damped oscillator, and the tuned mass damper that tames swaying buildings and bridges.',
    domain: 'mechanical',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 13',
    tags: ['Normal Modes', 'Beats', 'Resonance & Q', 'Tuned Mass Damper'],
    equationPreview: 'x(t) = \\frac{a}{\\sqrt{(1 - r^2)^2 + (2\\zeta r)^2}}\\cos(\\omega t - \\delta)',
    summary:
      'Pull one pendulum and watch its energy wander to its neighbour and back, excite pure normal modes, sweep a motor through resonance and watch the phase flip, then fit a tuned mass damper to a skyscraper or footbridge and compare it with an identical structure without one.',
    component: lab(() => import('./coupled-oscillators'), 'CoupledOscillatorsLab'),
    theory: {
      overview:
        'Anything with mass and springiness oscillates, and when oscillators are connected they share energy. A system of coupled oscillators has special patterns of motion, its normal modes, in which every part moves at one frequency. Any other motion is a mixture of modes, and when two modes have nearly equal frequencies their mixture shows beats: energy flows back and forth between the parts. Driving an oscillator near its natural frequency makes the response grow until damping limits it; how sharp that resonance is, is measured by the quality factor Q. Engineers use this physics to protect structures: a tuned mass damper is a small extra oscillator, tuned close to the structure’s own frequency, that swings against the structure and soaks up the energy that would otherwise build up.',
      equations: [
        {
          label: 'Normal Modes of Coupled Pendulums',
          latex:
            '\\begin{gathered} \\ddot{x}_j = -\\frac{g}{L}x_j + \\frac{k_c}{m}(x_{j+1} - 2x_j + x_{j-1}) \\\\ \\omega_n^2 = \\frac{g}{L} + \\frac{4k_c}{m}\\sin^2\\frac{n\\pi}{2N}, \\qquad \\phi_n(j) \\propto \\cos\\frac{n\\pi(j + \\tfrac12)}{N} \\end{gathered}',
          explanation:
            'In the lowest mode all pendulums swing together and the springs never stretch, so it has the plain pendulum frequency √(g/L). Higher modes stretch the springs more and are faster. The lab projects the motion onto these modes and evolves each one exactly, so the energy in each mode never changes when there is no damping.',
        },
        {
          label: 'Beats: Energy Exchange',
          latex:
            '\\begin{gathered} x_{1,2} = \\tfrac{a}{2}\\left(\\cos\\omega_1 t \\pm \\cos\\omega_2 t\\right) \\\\ x_1 = a\\cos\\tfrac{\\omega_2 - \\omega_1}{2}t\\,\\cos\\tfrac{\\omega_1 + \\omega_2}{2}t, \\qquad T_{\\text{swap}} = \\frac{1}{2(f_2 - f_1)} \\end{gathered}',
          explanation:
            'Pulling one of two pendulums starts both modes equally. They drift out of step, so the first pendulum’s swing dies away while the second one’s grows, and then the other way round. Weak coupling means close frequencies and slow exchange.',
        },
        {
          label: 'Driven Damped Oscillator',
          latex:
            '\\begin{gathered} \\ddot x + 2\\zeta\\omega_0\\dot x + \\omega_0^2 x = a\\,\\omega_0^2\\cos\\omega t \\\\ \\frac{X}{a} = \\frac{1}{\\sqrt{(1 - r^2)^2 + (2\\zeta r)^2}}, \\quad \\tan\\delta = \\frac{2\\zeta r}{1 - r^2}, \\quad Q = \\frac{1}{2\\zeta} \\end{gathered}',
          explanation:
            'With r = ω/ω₀: far below resonance the mass follows the drive (δ ≈ 0°); far above it barely moves and swings opposite the drive (δ ≈ 180°). At resonance δ = 90° and the amplitude is Q times the drive. The half-power bandwidth is f₀/Q, and after a change it takes about Q/π cycles for the response to settle.',
        },
        {
          label: 'Tuned Mass Damper (Den Hartog)',
          latex:
            '\\begin{gathered} \\mu = \\frac{m}{M}, \\qquad \\frac{f_d}{f_s} = \\frac{1}{1 + \\mu}, \\qquad \\zeta_d = \\sqrt{\\frac{3\\mu}{8(1 + \\mu)}} \\\\ \\left.\\frac{X}{X_{\\text{st}}}\\right|_{\\max} \\approx \\sqrt{1 + \\frac{2}{\\mu}} \\end{gathered}',
          explanation:
            'A damper only a few percent of the structure’s mass splits the single resonance into two much lower peaks. Den Hartog’s rules choose the tuning and damping (with ζ_d = c₂/(2mω_d)) that make the two peaks equal. The price is the damper’s own large stroke, and a mistuned damper helps far less.',
        },
      ],
      assumptions: [
        'Pendulums swing through small angles (sin θ ≈ θ), and the coupling springs act along the line of the bobs. The chain has free ends and identical pendulums. Damping acts on each bob alike (rate γ), which keeps the normal modes uncoupled. The motion is computed exactly from the modal solution: total energy drifts only by round-off (~10⁻¹²).',
        'The driven oscillator is pushed through its spring by a crank (x″ + 2ζω₀x′ + ω₀²x = aω₀² cos φ). Each step uses the exact solution, steady state plus an exactly decaying transient, re-anchored whenever the drive frequency changes, so a slow sweep has no integration error.',
        'Each structure is modelled by its first vibration mode as a single mass M, spring and damper (ζ_s). The shape drawn on the towers is only illustrative. The tuned mass damper is a second mass on a spring and dashpot. Its damping makes the modes non-classical, so this system is integrated with RK4 (≥ 120 steps per period; energy error ~10⁻⁶ over 250 periods without damping). Its frequency-response curves are exact complex-algebra results, and the RK4 steady state matches them to 10⁻⁵.',
        'Loads are idealised: a steady sinusoidal force (wind vortex shedding, footfalls), a slow sweep, or an instantaneous gust (a velocity kick). Sizes are illustrative, with the force amplitude set by the static deflection it would cause. Real dampers also have to limit their stroke, and real buildings have several modes.',
      ],
      experiments: [
        {
          title: 'Beats Between Two Pendulums',
          prompt:
            'In Coupled Pendulums, start with two pendulums and Pull Pendulum 1. Watch the energy plot, then try Mode 1 and Mode 2. Increase the coupling spring, and finally try 6 or 8 pendulums.',
          takeaway:
            'With L = 0.8 m and k_c/m = 0.7 s⁻² the modes are 0.557 Hz (in step) and 0.588 Hz (opposite), so the energy swaps completely about every 16 s. Starting in a pure mode, nothing is exchanged: each mode keeps its energy forever. Stronger coupling spreads the frequencies apart and speeds up the exchange. With 8 pendulums the modes fill a band from 0.557 to 0.615 Hz and a single pull spreads along the chain like a wave.',
        },
        {
          title: 'Resonance & the Phase Flip',
          prompt:
            'In Driven Resonance, set the drive well below f₀, then press Drive at f₀ and wait, then drive at 2f₀. Watch the phasors and δ. Finally run the Slow Sweep with ζ = 0.05 and again with a much smaller ζ.',
          takeaway:
            'At f = 0.5 f₀ the mass follows the motor (gain 1.33, δ = 3.8°). At f₀ the amplitude builds over several cycles to Q = 10 times the drive, with the mass a quarter-cycle behind (δ = 90°). At 2 f₀ it moves only a third as much and opposite the drive (δ = 176°). Lighter damping gives a taller, narrower peak, and a sweep can pass through it before the amplitude has time to build up.',
        },
        {
          title: 'Taming a Swaying Tower',
          prompt:
            'In Tuned Mass Damper, run the Tall Building at resonance and compare the two towers. Lock the damper, then try Mistuned Damper and Frequency Sweep. Change μ and press Apply Den Hartog Optimum.',
          takeaway:
            'A damper with 1 % of the modal mass, tuned to f_d/f_s = 0.990 with ζ_d = 6.1 %, cuts the peak amplification from 50 to 11.6. At resonance the sway drops from 200 mm to about 40 mm, while the damper itself swings about 0.32 m. Locked, it is just extra mass. Tuned 12 % too high, it leaves a peak of 32. Doubling μ lowers the peaks further, close to Den Hartog’s √(1 + 2/μ).',
        },
      ],
    },
  },
  {
    id: 'sound-waves',
    title: 'Sound & Standing Waves: Strings, Pipes, Beats & the Doppler Effect',
    subtitle:
      'Pluck a real guitar or piano string, blow across open and closed pipes, build a square wave from sine waves, tune out beats, and stand beside a passing race car or a supersonic jet. Every sound can be heard.',
    domain: 'waves',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 14',
    tags: ['Harmonics', 'Standing Waves', 'Fourier & Beats', 'Doppler & Mach Cone'],
    equationPreview: 'f_n = \\frac{n}{2L}\\sqrt{\\frac{T}{\\mu}}',
    summary:
      'Exact standing waves on strings and in air columns, Fourier synthesis with the Gibbs overshoot, beats between two tones, and a moving source solved in retarded time: Doppler shift, Mach cone and sonic boom. Web Audio plays the same solution that is drawn.',
    component: lab(() => import('./sound-waves'), 'SoundWavesLab'),
    theory: {
      overview:
        'Sound is a pressure wave, and a musical note is a standing wave: a wave trapped between two ends, reflecting back and forth so that only wavelengths that fit can survive. A string fixed at both ends or a column of air in a pipe therefore vibrates at a fundamental frequency and its overtones, and the mixture of overtones, set by how the note is started, gives each instrument its timbre. Fourier showed that any periodic sound is a sum of such sine waves. Two sine waves of nearly equal pitch add into beats, which musicians use to tune. When the source moves, the waves it sends ahead are squeezed and those behind are stretched: the Doppler effect. Faster than sound, the wavefronts pile up into a Mach cone, heard on the ground as a sonic boom.',
      equations: [
        {
          label: 'Vibrating String (Mersenne–Taylor)',
          latex:
            '\\begin{gathered} y(x,t) = \\sum_n \\left(a_n\\cos\\omega_n t + b_n\\sin\\omega_n t\\right)e^{-\\sigma_n t}\\sin\\frac{n\\pi x}{L} \\\\ f_n = \\frac{n}{2L}\\sqrt{\\frac{T}{\\mu}}\\,\\sqrt{1 + Bn^2}, \\qquad a_n = \\frac{2h\\sin(n\\pi\\beta)}{n^2\\pi^2\\beta(1-\\beta)} \\end{gathered}',
          explanation:
            'Each mode n has n half-wavelengths between the ends. Plucking a height h at βL gives the triangle’s Fourier coefficients aₙ, so every harmonic with a node at the pluck point is missing. A hammer sets the initial velocity instead (the bₙ): Helmholtz’s struck string. Real steel wire is stiff, which stretches the overtones sharp by √(1 + Bn²), with B = π³Ed⁴/(64TL²).',
        },
        {
          label: 'Air Columns',
          latex:
            '\\begin{gathered} c = \\sqrt{\\frac{\\gamma RT}{M}}, \\qquad \\Delta = 0.61\\,r \\\\ f_n^{\\text{open}} = \\frac{n\\,c}{2(L + 2\\Delta)}, \\qquad f_n^{\\text{closed}} = \\frac{(2n-1)\\,c}{4(L + \\Delta)} \\end{gathered}',
          explanation:
            'An open end is a pressure node, which sits about 0.61 r beyond the end of the pipe; a closed end is a pressure antinode, where the air cannot move. So a pipe open at both ends has every harmonic, and the same pipe closed at one end sounds an octave lower with only the odd harmonics: the hollow sound of a clarinet. The speed of sound, and with it every pitch, rises with temperature.',
        },
        {
          label: 'Fourier Synthesis & Beats',
          latex:
            '\\begin{gathered} \\text{square}(\\theta) = \\frac{4}{\\pi}\\sum_{n\\ \\text{odd}}\\frac{\\sin n\\theta}{n}, \\qquad \\max S_N \\to 1.179 \\\\ \\cos 2\\pi f_1 t + \\cos 2\\pi f_2 t = 2\\cos\\pi(f_1 - f_2)t\\,\\cos\\pi(f_1 + f_2)t \\end{gathered}',
          explanation:
            'Adding harmonics with the right amplitudes builds any periodic wave, and Parseval’s theorem says how much of its power the first N carry. Near a jump the partial sums always overshoot by about 9 % of the jump (the Gibbs phenomenon), however many terms are used. Two close tones are heard at their average pitch, swelling and fading |f₁ − f₂| times a second.',
        },
        {
          label: 'Moving Source: Doppler Shift & Mach Cone',
          latex:
            '\\begin{gathered} |\\mathbf r_o - \\mathbf r_s(t_e)| = c\\,(t - t_e), \\qquad f = \\frac{f_0}{1 - M\\cos\\theta}, \\quad M = \\frac{v_s}{c} \\\\ \\sin\\mu = \\frac{1}{M} \\end{gathered}',
          explanation:
            'What you hear at time t left the source at the emission time tₑ, when the source was c(t − tₑ) away. The received frequency depends on the angle θ between the source’s velocity and the line to you at that moment: f₀/(1 − M) head-on, f₀/(1 + M) going away. Faster than sound, no sound reaches you until the Mach cone of half-angle μ does; then two sounds, emitted at different times, arrive together.',
        },
      ],
      assumptions: [
        'Strings are ideal, uniform and fixed at both ends; stiffness enters only through the inharmonicity B of the plain steel strings (wound strings are treated as flexible). The hammer is an instantaneous blow over 2 % of the string with no felt compliance, so struck tones are brighter than a real piano’s. Each mode decays at σₙ = σ₁(1 + κ(n² − 1)), a simple stand-in for air and internal friction that makes high overtones die first. The motion is the exact sum of 60 modes (120 for the sound), computed directly at each moment, so nothing drifts; the drawing runs in slow motion so the fundamental appears at 0.5 Hz.',
        'Pipes are straight cylinders with plane waves (the radius is small compared with the wavelength) and an unflanged open end, Δ = 0.6133 r (Levine & Schwinger 1948). Air is dry and ideal (γ = 1.4, M = 28.96 g/mol), giving 343.2 m/s at 20 °C. The tones you hear use only the pipe’s own resonances with amplitudes 1/h; real instruments add a mouthpiece or reed, tone holes and a flaring bell.',
        'Fourier series use the exact coefficients of unit-amplitude square, sawtooth and triangle waves. Beats are the exact sum of two equal-amplitude cosines.',
        'The moving source is a point emitter flying straight and level at constant speed through still air; the listener is stationary. Arrival times are solved exactly (a quadratic in tₑ), so the Doppler shift, the silence before the cone, the boom and the two arrivals after it all follow from geometry. Loudness falls as 1/r only: the extra loudening of a fast approaching source, wind, ground reflections and the real N-shaped pressure jump of a sonic boom are not modelled.',
      ],
      experiments: [
        {
          title: 'Harmonics of a Plucked String',
          prompt:
            'Take the guitar high E, pluck near the bridge (0.1 L), then at the middle (0.5 L), listening each time and watching the spectrum. Try One Standing Wave with n = 1 to 4. Then raise the fret to 12, and switch to the piano string.',
          takeaway:
            'The open string sounds E4 at 329.6 Hz (v = 427 m/s along it). Plucked at the middle, every even harmonic vanishes and the tone turns soft and hollow; near the bridge it is bright with many overtones. Fret 12 halves the length and gives E5 at 659.3 Hz. The piano’s thick steel wire is stiff (B = 4.3 × 10⁻⁴), so its 10th partial is 36 cents sharp, which is why pianos are tuned with stretched octaves.',
        },
        {
          title: 'Open vs Closed Pipes',
          prompt:
            'Start with the flute-like tube, then press One End Closed and compare the frequencies and the resonance ladder. Step the resonance from 1 to 3. Try the 512 Hz resonance tube, then warm the air from 20 °C to 35 °C.',
          takeaway:
            'Closing one end drops the 0.644 m tube from C4 (261.7 Hz) to 132.0 Hz, nearly an octave lower, and removes every even harmonic. The resonance tube answers a 512 Hz tuning fork at 15.8 cm, 49.4 cm and 82.9 cm: successive resonances are λ/2 = 33.5 cm apart, giving c = 2f·ΔL = 343 m/s without knowing the end correction. Warming the air to 35 °C raises c to 351.9 m/s and every pitch by 43 cents.',
        },
        {
          title: 'From Sine Waves to Sonic Booms',
          prompt:
            'In Fourier & Beats, build a square wave with 1, 9 and 59 harmonics and watch the overshoot. Switch to Beats and tune tone 2 until the beats stop. Then in Doppler & Sonic Boom, listen to the race car, and finally the Concorde.',
          takeaway:
            'The fundamental alone carries 81 % of a square wave’s power, nine harmonics 96 %, but the overshoot at each jump stays near 9 % however many are added. Tones of 440 and 443 Hz beat three times a second. The race car’s 300 Hz engine note drops from 405 Hz to 238 Hz as it passes, 9.2 semitones. At Mach 2 the cone has a 30° half-angle: a listener 150 m from the flight line hears nothing until the jet is 260 m past, then the boom, then two sounds at once.',
        },
      ],
    },
  },
  {
    id: 'dc-circuits',
    title: "DC Circuits: Kirchhoff's Laws, RC Charging & Internal Resistance",
    subtitle:
      'Build circuits on a breadboard and watch Kirchhoff’s laws hold at every junction, charge and discharge capacitors and follow the energy, and measure the EMF and internal resistance of real cells from a lemon to a car battery.',
    domain: 'electromagnetism',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 15',
    tags: ["Kirchhoff's Laws", "Ohm's Law", 'RC Time Constant', 'Internal Resistance'],
    equationPreview: '\\sum I = 0, \\qquad v_C = \\varepsilon\\left(1 - e^{-t/RC}\\right)',
    summary:
      'A breadboard circuit builder solved exactly by modified nodal analysis, with live currents, potentials and meters, and capacitors advanced through the circuit’s own time constants. A textbook RC circuit with the energy split between capacitor and resistor, and real cells measured the way a lab practical does it.',
    component: lab(() => import('./dc-circuits'), 'DcCircuitsLab'),
    theory: {
      overview:
        'Every electric circuit obeys two rules stated by Gustav Kirchhoff in 1845. At a junction, the current flowing in equals the current flowing out, because charge is conserved. Around any closed loop, the rises and drops in potential add to zero, because a charge that goes round the loop ends where it started with the same energy. Together with Ohm’s law, V = IR, these rules fix every current and voltage in any network of batteries and resistors. Capacitors bring in time: they store charge, so a circuit containing resistance R and capacitance C settles over a time constant τ = RC, and charging one through a resistor always turns as much energy into heat as it stores. Real batteries are not ideal either. Their chemistry sets the EMF ε, but driving current through the cell itself costs some of that voltage, so the terminal voltage falls as more current is drawn.',
      equations: [
        {
          label: "Ohm's Law & Kirchhoff's Laws",
          latex:
            '\\begin{gathered} V = IR, \\qquad \\sum_{\\text{junction}} I_{\\text{in}} = \\sum_{\\text{junction}} I_{\\text{out}}, \\qquad \\sum_{\\text{loop}} \\Delta V = 0 \\\\ R_{\\text{series}} = R_1 + R_2, \\qquad \\frac{1}{R_{\\text{parallel}}} = \\frac{1}{R_1} + \\frac{1}{R_2}, \\qquad P = IV = I^2R \\end{gathered}',
          explanation:
            'The junction rule is conservation of charge; the loop rule is conservation of energy. Resistors in series carry the same current and share the voltage; in parallel they share the voltage and split the current. Two identical bulbs in series on one battery each get half the voltage and half the current, so only a quarter of the power.',
        },
        {
          label: 'Modified Nodal Analysis (how the builder solves a circuit)',
          latex:
            '\\begin{gathered} \\begin{pmatrix} G & B \\\\ B^{\\mathsf T} & -D \\end{pmatrix} \\begin{pmatrix} \\mathbf V \\\\ \\mathbf I \\end{pmatrix} = \\begin{pmatrix} \\mathbf 0 \\\\ \\mathbf e \\end{pmatrix} \\\\ C\\,\\dot{\\mathbf v} = \\mathbf s_0 - K\\mathbf v \\;\\Rightarrow\\; \\mathbf v(t) = \\sum_j c_j\\,\\mathbf u_j\\,e^{-t/\\tau_j} + \\mathbf v_\\infty \\end{gathered}',
          explanation:
            'Points joined by wire are one node. Each node gets a junction-rule equation (conductances G); each battery and capacitor adds a loop equation fixing the voltage across it (its EMF, or the capacitor’s present voltage, less its internal resistance D times its current I). Solving gives every potential and current at once. The capacitor currents are then linear in the capacitor voltages, so their evolution splits into independent modes, each decaying with one of the circuit’s time constants τⱼ: the lab steps them exactly.',
        },
        {
          label: 'Charging a Capacitor Through a Resistor',
          latex:
            '\\begin{gathered} v_C(t) = \\varepsilon\\left(1 - e^{-t/RC}\\right), \\qquad I(t) = \\frac{\\varepsilon}{R}\\,e^{-t/RC} \\\\ W_{\\text{battery}} = Q\\varepsilon = C\\varepsilon^2 = \\underbrace{\\tfrac12 C\\varepsilon^2}_{\\text{stored}} + \\underbrace{\\tfrac12 C\\varepsilon^2}_{\\text{heat in } R} \\end{gathered}',
          explanation:
            'After one time constant τ = RC the capacitor has 63 % of its final voltage, and 99.3 % after 5τ. The battery pushes the whole charge Q = Cε through its full EMF, but the capacitor stores only half that energy: the other half heats the resistor, whatever its resistance. Raising the voltage in N small steps instead cuts the heat to 1/N of the energy stored.',
        },
        {
          label: 'EMF, Internal Resistance & Maximum Power',
          latex:
            '\\begin{gathered} V = \\varepsilon - Ir, \\qquad I = \\frac{\\varepsilon}{R + r} \\\\ P_{\\text{load}} = \\frac{\\varepsilon^2 R}{(R + r)^2} \\le \\frac{\\varepsilon^2}{4r}, \\qquad \\eta = \\frac{R}{R + r} \\end{gathered}',
          explanation:
            'The terminal voltage falls in a straight line as current rises: plotting V against I gives ε as the intercept and −r as the gradient, the standard lab practical. A load takes the most power when its resistance matches the cell’s, R = r, but then half the energy is wasted inside the cell (η = 50 %). Power stations and batteries therefore run with R ≫ r.',
        },
      ],
      assumptions: [
        'Wires, closed switches and ammeters have zero resistance and voltmeters draw no current, so points joined by wire are a single node at one potential. Where wires run in parallel, the current divides as if every wire segment had the same tiny resistance. Resistors and bulbs are ohmic; a real tungsten filament’s resistance rises several-fold as it heats, so a bulb at half its rated voltage actually draws more than half its rated current. A bulb glows fully at 3 W.',
        'Batteries keep a constant EMF and internal resistance (0 = ideal) and never run down. An ideal battery shorted by a wire drives an unlimited current, which the lab flags. Ideal batteries joined in a loop with no resistance between them (two in parallel) are given 1 µΩ each, so equal EMFs share the current equally and unequal ones show up as a short circuit.',
        'Capacitors are ideal apart from a 10 mΩ equivalent series resistance, typical of an electrolytic, with no leakage. So a capacitor wired straight across a battery charges in ESR·C (microseconds) rather than instantly, and capacitors wired directly in parallel share their charge just as fast.',
        'The circuit is solved by modified nodal analysis, and the capacitor voltages are advanced exactly through the network’s eigenmodes (its time constants), so there is no step-size error however different the time constants are. The work done by the batteries is integrated exactly too, so heat = work − change in stored energy holds throughout.',
        'The RC Charging scenario uses an ideal battery, resistor and capacitor. In stepped charging each step is held for 5τ, so every step finishes within 0.7 % of its target.',
        'Cells use typical values for fresh cells at room temperature: AA alkaline 1.58 V and 0.2 Ω (Energizer’s E91 datasheet gives 150–300 mΩ), 9 V alkaline 9.5 V and 1.5 Ω, Li-ion 18650 3.7 V and 50 mΩ, lead–acid car battery 12.6 V and 10 mΩ, and a lemon cell 0.9 V and 1.8 kΩ (from about 0.9 V and 0.5 mA short-circuit current). Real internal resistance rises as a cell discharges, ages or gets cold. Each meter reading gets 0.3 % random scatter (optional) and is rounded like a 3½-digit autoranging multimeter.',
      ],
      experiments: [
        {
          title: 'Kirchhoff on the Breadboard',
          prompt:
            'Load Series vs Parallel Bulbs and compare the two circuits. Then load Kirchhoff: Two Batteries, read the three ammeters and click the top junction. Finally load the Wheatstone Bridge and change Rₓ from 300 Ω to 310 Ω.',
          takeaway:
            'In series each bulb gets 3 V and 0.25 A, so 0.75 W: a quarter of the 3 W each parallel bulb gets, while the parallel battery supplies four times the current (1 A). In the two-battery circuit the ammeters read 1.33 A, 1.11 A and −0.22 A: 1.33 A flows into the junction and 1.11 + 0.22 A flow out. The minus sign means the 6 V battery is being pushed backwards, i.e. charged. The bridge reads exactly zero at balance (100/200 = 150/300), and a 3 % change in Rₓ already sends 0.39 mA through the meter, which is why bridges measure resistance so precisely.',
        },
        {
          title: 'Where Does the Energy Go?',
          prompt:
            'In RC Charging, charge the 470 µF capacitor through 10 kΩ from 6 V and watch it pass the 63 % line. Compare the energy bars, then try R = 100 Ω. Now choose Charge in Steps with N = 4. In the Circuit Builder, load the Two-Capacitor Puzzle and close its switch.',
          takeaway:
            'τ = 4.7 s: the current starts at 0.6 mA and v_C reaches 3.79 V (63 %) after one τ. The battery supplies Cε² = 16.9 mJ; the capacitor ends with 8.5 mJ and the resistor gets the other 8.5 mJ, for 10 kΩ or 100 Ω alike (a smaller R just gives a bigger, shorter current). Charging in four steps cuts the heat to about a quarter of the energy stored. In the puzzle the charge shares out to 4.5 V on each capacitor, so 40.5 mJ falls to 20.25 mJ: half the energy is lost in the resistor, however small it is.',
        },
        {
          title: 'Measuring a Battery Like a Lab Practical',
          prompt:
            'Pick the AA cell and press Sweep 8 Loads: compare the fitted EMF and r with the true values. Slide the load from 10 Ω down to 0.05 Ω and watch the power and efficiency. Then try the car battery at R = 0.05 Ω (a starter motor) and the lemon cell.',
          takeaway:
            'The V–I readings fall on a straight line whose intercept is ε (1.58 V) and whose gradient is −r (0.2 Ω). At 10 Ω the cell is 98 % efficient but delivers only 0.24 W; the most it can deliver is 3.1 W, at R = r with η = 50 %; at 0.05 Ω it pushes 6.3 A but the terminal voltage collapses to 0.32 V. The car battery’s 10 mΩ lets it drive 210 A into a starter motor with the voltage dipping only to 10.5 V, which is why headlights dim while cranking. The lemon’s 1.8 kΩ limits it to 0.5 mA, so it cannot light a bulb at all.',
        },
      ],
    },
  },
  {
    id: 'radioactive-decay',
    title: 'Radioactive Decay: Half-Life, Decay Chains & Radiocarbon Dating',
    subtitle:
      'Watch individual nuclei decay at random while the sample keeps to its half-life, hear the Geiger counter, milk a hospital technetium generator, follow uranium-238 into secular equilibrium, and date samples by counting carbon-14 decays.',
    domain: 'nuclear',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 16',
    tags: ['Half-Life', 'Poisson Statistics', 'Bateman Equations', 'Radiocarbon Dating'],
    equationPreview: 'N(t) = N_0\\,2^{-t/T_{1/2}}, \\qquad A = \\lambda N',
    summary:
      'Real isotopes from thoron to uranium-238, each nucleus given an exact random lifetime; Poisson counting with background and a half-life measured from the data. Decay chains solved exactly at any time scale, from a Tc-99m generator to the 14-step uranium series, and radiocarbon ages with their counting uncertainty.',
    component: lab(() => import('./radioactive-decay'), 'RadioactiveDecayLab'),
    theory: {
      overview:
        'An unstable nucleus has no memory and gives no warning: in every instant it has the same small chance of decaying, however long it has already existed. Which nucleus goes next is pure chance, yet a large sample decays with clockwork regularity: the number left halves every half-life, and so does the activity, the number of decays per second. Counting those decays is itself random (Poisson statistics), which limits how precisely a half-life or an age can be measured. Many nuclei decay into nuclei that are radioactive too. In such chains each daughter grows in until it decays as fast as it is made, an equilibrium that lets hospitals milk technetium-99m from molybdenum-99 and fills uranium ore with radium and radon. And because living things stop taking in carbon-14 when they die, the fraction left in a sample is a clock reaching back about 50,000 years.',
      equations: [
        {
          label: 'Exponential Decay Law',
          latex:
            '\\begin{gathered} \\frac{dN}{dt} = -\\lambda N \\;\\Rightarrow\\; N(t) = N_0\\,e^{-\\lambda t} = N_0\\,2^{-t/T_{1/2}} \\\\ \\lambda = \\frac{\\ln 2}{T_{1/2}}, \\qquad A = \\lambda N, \\qquad \\tau = \\frac{1}{\\lambda} = 1.443\\,T_{1/2} \\end{gathered}',
          explanation:
            'Each nucleus lives a random, exponentially distributed time; the lab draws every lifetime exactly as t = −ln(1 − U)/λ from a uniform random number U. On average N₀/2ᵏ are left after k half-lives, and the number left in any one run scatters around that by about √(N₀p(1 − p)), where p is the fraction expected to remain.',
        },
        {
          label: 'Counting Statistics & Measuring T½',
          latex:
            '\\begin{gathered} P(n) = \\frac{\\mu^n e^{-\\mu}}{n!}, \\qquad \\sigma_n = \\sqrt{\\mu} \\\\ \\ln L = \\sum_i \\left(c_i \\ln \\mu_i - \\mu_i\\right), \\qquad \\mu_i = a\\left(e^{-\\lambda t_i} - e^{-\\lambda t_{i+1}}\\right) + b \\end{gathered}',
          explanation:
            'The number of counts in a fixed time follows the Poisson distribution, so a count of n is uncertain by about √n. The half-life is fitted to the counts in successive intervals, as in a lab practical: the decay constant λ and amplitude a that make the observed counts most likely, with the background b measured beforehand. Its uncertainty, from the curvature of the likelihood, shrinks roughly as 1/√(counts) and grows when background dilutes the signal.',
        },
        {
          label: 'Decay Chains (Bateman Equations)',
          latex:
            '\\begin{gathered} \\frac{dN_B}{dt} = f\\lambda_A N_A - \\lambda_B N_B \\\\ A_B = \\frac{f\\lambda_B\\,A_A(0)}{\\lambda_B - \\lambda_A}\\left(e^{-\\lambda_A t} - e^{-\\lambda_B t}\\right), \\qquad t_{\\max} = \\frac{\\ln(\\lambda_B/\\lambda_A)}{\\lambda_B - \\lambda_A} \\end{gathered}',
          explanation:
            'A daughter fed by a fraction f of its parent’s decays grows in, peaks at t_max and then follows the parent. If the parent lives much longer (secular equilibrium) the two activities become equal; if it lives somewhat longer (transient equilibrium) their ratio settles at fλ_B/(λ_B − λ_A); if the daughter lives longer there is no equilibrium. The lab solves whole chains with an exact matrix exponential, which stays accurate where the textbook sum of exponentials cancels away.',
        },
        {
          label: 'Radiocarbon Dating',
          latex:
            '\\begin{gathered} F = \\frac{A}{A_0} = e^{-\\lambda t}, \\qquad t = -\\frac{T_{1/2}}{\\ln 2}\\ln F, \\qquad \\sigma_t = \\frac{1}{\\lambda}\\,\\frac{\\sigma_R}{R} \\\\ A_0 = 0.226\\ \\text{Bq per gram of carbon}, \\qquad t_{\\text{conv}} = -8033\\ \\text{y} \\times \\ln F \\end{gathered}',
          explanation:
            'The net count rate R (sample minus a blank counted equally long) gives the fraction F of the living ¹⁴C level left, and so the age; Poisson errors on both counts set σ_R. When the signal is under 2σ only a minimum age can be quoted. Laboratories report “conventional” ages with Libby’s original half-life (5568 years, mean life 8033 years), about 2 % younger, and then calibrate them to calendar years.',
        },
      ],
      assumptions: [
        'Each nucleus decays independently with a constant probability per unit time, and its lifetime is drawn exactly, so there is no time-step error. In the Half-Life scenario the daughters are not followed: for radon-220, the polonium-216 it makes lives only 0.15 s and in a real experiment would add counts of its own.',
        'Each decay reaches the Geiger tube with the chosen probability, independently of the others, and the counter has no dead time (a real tube misses counts above a few hundred per second). Background is a random 0.4 counts per second, about 25 per minute as in a typical classroom; it is only included for the minute-scale school sources, since over longer half-lives it would swamp a sample this small.',
        'Half-lives are evaluated nuclear data (ENSDF/DDEP). 87.5 % of ⁹⁹Mo decays feed ⁹⁹ᵐTc, and ⁹⁹Tc (211,000 years) is treated as stable. The uranium-238 series follows its main line; side branches under 0.2 % are folded in, and radon is assumed to stay in the rock (in reality some escapes, which is how it reaches houses). Elution removes all the technetium at once, while a real generator yields about 80–90 %.',
        'Chains are solved with a matrix exponential: a short, well-conditioned Taylor step, then repeated squaring of a non-negative matrix, which only adds positive numbers. The result stays accurate to roundoff from a microsecond to billions of years, even for deep members where the textbook sum of exponentials cancels. The individual nuclei on screen follow the same chain by exact event-driven Monte Carlo.',
        'Radiocarbon assumes the atmosphere’s ¹⁴C level has always been today’s pre-1950 level and that the sample is uncontaminated. Real ages need calibration, because the atmospheric level has varied. Living carbon gives 0.226 Bq per gram, the counter (liquid scintillation) is 80 % efficient, and Poisson counting is the only source of error.',
      ],
      experiments: [
        {
          title: 'Randomness and the Half-Life',
          prompt:
            'Take radon-220 with 100 nuclei and press Reset a few times, noting how many are left after one half-life. Repeat with 2,500 nuclei. Switch on the Geiger counter and watch the half-life fitted to the counts as they accumulate; then try 2,500 nuclei with the efficiency at 100 %.',
          takeaway:
            'With 100 nuclei about 50 ± 5 are left after 55.6 s, a ±10 % scatter; with 2,500 it is 1,250 ± 25, only ±2 %. The scatter shrinks as 1/√N. The clicks come at irregular moments, because no nucleus knows when it will decay, yet the count rate halves every 55.6 s. Fitted to the counts, the half-life ends up within about ±8 % for 900 nuclei seen at 40 % efficiency over the background, and ±2.4 % for 2,500 nuclei at 100 %: precision grows only as the square root of the number of counts.',
        },
        {
          title: 'Milking the Technetium Cow',
          prompt:
            'In Decay Chains, run the ⁹⁹ᵐTc generator without milking it. Then press Reset, tick “Milk it every 24 hours” and watch a week of elutions. Finally switch to ⁹⁰Sr → ⁹⁰Y.',
          takeaway:
            'Left alone, the ⁹⁹ᵐTc activity peaks at 22.8 hours at 0.688 of the starting ⁹⁹Mo activity, then follows the molybdenum at 0.963 of its activity (transient equilibrium). Milked daily, it gives 0.688, 0.534, 0.415, … of the starting activity: about 22 % less each day as the 66-hour ⁹⁹Mo runs down, which is why hospitals get a fresh generator every week. ⁹⁰Y reaches half the ⁹⁰Sr activity after 64 hours and 99.9 % after 27 days, although there is only one ⁹⁰Y atom for every 4,000 of ⁹⁰Sr.',
        },
        {
          title: 'Clocks in Rocks and Bones',
          prompt:
            'In the Uranium-238 Series, jump to 1,000 years, then to 1 million years, then to 4.5 billion. In Radiocarbon Dating, count the 4,500-year-old charcoal, then the mammoth tusk, and then count the tusk for a week with the background lowered to 0.1 cpm. Finally try the mystery sample.',
          takeaway:
            'After 1,000 years radium-226 has only 1.7 millionths of the uranium’s activity: it waits for ²³⁴U (245,000 years) and ²³⁰Th (75,000 years) to grow in. By 1 million years it is at 0.91, and every member is within 1 % by 1.8 million years. After one ²³⁸U half-life there is one ²⁰⁶Pb atom for every ²³⁸U atom: the uranium–lead clock. Five grams of 4,500-year-old charcoal counted for a day dates to about ±40 years. The 40,000-year-old tusk gives only ±800 years, because its count rate is barely above the background; a week behind better shielding brings that to ±150 years. Conventional ages come out about 2 % younger.',
        },
      ],
    },
  },
  {
    id: 'rotational-dynamics',
    title: 'Rotational Dynamics: Rolling Races, Angular Momentum & Gyroscopes',
    subtitle:
      'Race spheres, cylinders and hoops down a ramp, spin faster by pulling in your arms, lock two flywheels together with a clutch, and watch a gyroscope precess and nutate instead of falling over.',
    domain: 'classical',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 17',
    tags: ['Moment of Inertia', 'Rolling & Slipping', 'Angular Momentum', 'Gyroscope'],
    equationPreview: 'a = \\frac{g\\sin\\theta}{1 + I/mR^2}, \\qquad \\Omega \\approx \\frac{mgl}{I_3\\,\\omega_s}',
    summary:
      'Race five shapes down an adjustable ramp and find the grip each needs to roll, pull weights in on a spinning platform to trade inertia for spin, drop one flywheel onto another to see angular momentum shared and energy lost, then launch a 3D gyroscope and compare its precession and nutation with the exact theory.',
    component: lab(() => import('./rotational-dynamics'), 'RotationalDynamicsLab'),
    theory: {
      overview:
        'For turning motion, the moment of inertia I plays the part that mass plays for straight-line motion: a torque gives an angular acceleration τ = Iα, a spinning body carries angular momentum L = Iω and kinetic energy ½Iω². Unlike mass, I depends on where the mass sits: the same mass far from the axis is much harder to spin up. That decides which shape wins a race down a ramp, because part of the falling energy has to go into spinning. With no torque from outside, L cannot change, so a spinning skater who pulls in their arms must spin faster, and two flywheels clutched together share their angular momentum even though friction turns some of their energy into heat. A torque changes the direction of L as well as its size: on a spinning gyroscope, gravity’s torque is sideways, so instead of falling over the axis swings around the vertical (precession), wobbling as it goes (nutation).',
      equations: [
        {
          label: 'Rolling Down a Ramp',
          latex:
            '\\begin{gathered} a = \\frac{g\\sin\\theta}{1 + \\beta}, \\qquad \\beta = \\frac{I}{mR^2}, \\qquad t = \\sqrt{\\frac{2L(1 + \\beta)}{g\\sin\\theta}} \\\\ \\text{rolls if } \\mu_s \\ge \\frac{\\beta}{1 + \\beta}\\tan\\theta, \\quad \\text{otherwise } a = g(\\sin\\theta - \\mu_k\\cos\\theta) \\end{gathered}',
          explanation:
            'A rolling body’s contact point is momentarily at rest (v = Rω), so friction must spin it up and part of mg sin θ is used doing so. Only the shape factor β matters, not the mass or the size. A body with too little grip skids: it then accelerates at the sliding rate, whatever its shape, and friction turns μk N (v − Rω) of power into heat.',
        },
        {
          label: 'Conservation of Angular Momentum',
          latex:
            '\\begin{gathered} L = I\\omega = (I_0 + 2mr^2)\\,\\omega = \\text{constant} \\\\ K = \\frac{L^2}{2I}, \\qquad W_{\\text{arms}} = \\int_r^{r_0} 2m\\omega^2 r\\,dr = \\Delta K \\end{gathered}',
          explanation:
            'With no torque from outside, pulling the weights in lowers I, so ω must rise. Kinetic energy is not conserved: the arms pull inward against the weights’ tendency to fly outward, and the work they do becomes extra rotational energy. Letting the weights out gives it back.',
        },
        {
          label: 'Clutch: a Rotational Inelastic Collision',
          latex:
            '\\begin{gathered} \\omega_f = \\frac{I_1\\omega_1 + I_2\\omega_2}{I_1 + I_2} \\\\ Q = \\tfrac12 I_{\\text{red}}(\\omega_1 - \\omega_2)^2, \\quad I_{\\text{red}} = \\frac{I_1 I_2}{I_1 + I_2}, \\quad t_{\\text{lock}} = \\frac{I_{\\text{red}}\\,|\\omega_1 - \\omega_2|}{\\tau} \\end{gathered}',
          explanation:
            'The friction torques on the two disks are equal and opposite, so the total L is unchanged, exactly as momentum is in a perfectly inelastic collision. The energy turned into heat depends only on the inertias and the speed difference. A stronger clutch only makes the slipping end sooner.',
        },
        {
          label: 'The Heavy Gyroscope',
          latex:
            '\\begin{gathered} \\frac{d\\vec L}{dt} = \\vec r_{\\text{cm}} \\times m\\vec g, \\qquad I_1\\cos\\theta\\,\\Omega^2 - L_3\\,\\Omega + mgl = 0 \\\\ \\Omega \\approx \\frac{mgl}{I_3\\,\\omega_s}, \\qquad T_{\\text{nut}} \\approx \\frac{2\\pi I_1}{I_3\\,\\omega_s} \\end{gathered}',
          explanation:
            'Gravity’s torque is horizontal and at right angles to L, so it turns L around the vertical instead of tipping it over. The exact steady precession rate Ω is the slow root of the quadratic; it exists only if the spin is fast enough (L₃² ≥ 4I₁mgl cos θ). Any other launch nutates between two tilts, the roots of a cubic in cos θ, which the lab solves exactly. Faster spin means slower precession and smaller, quicker nutation.',
        },
      ],
      assumptions: [
        'Rolling race: rigid bodies with point contact, no rolling resistance and no air drag. Coulomb friction: static friction up to μs N, kinetic friction μk N while slipping. The block is frictionless (β = 0) as the reference with no rotation. Each body’s acceleration is constant, so the race uses exact constant-acceleration formulas and the finish line is hit exactly; energy, including the heat from slipping, balances to about 10⁻¹¹. A body that slips at the start keeps slipping, because on a ramp too steep for its grip the slip speed only grows.',
        'Spinning platform: the person and stool are one fixed inertia I₀ on a frictionless bearing, and the two weights are point masses that the arms move in or out at a steady radial speed. ω follows from L = Iω at every instant, and the platform angle is integrated exactly (an arctangent formula). The small radial kinetic energy of the moving weights is left out, so W = ΔK holds between moments when the weights are still.',
        'Clutch: two coaxial disks on frictionless bearings. While the faces slip, the clutch applies a constant friction torque τ (dry friction, independent of slip speed) until the speeds match, and then the disks lock. The motion is exact piece by piece, so L is conserved to round-off and kinetic energy plus heat always equals the starting energy.',
        'Gyroscope: a symmetric top on a fixed frictionless pivot. The rotor is a uniform thin disk (I₃ = ½mR², I₁ = ¼mR² + ml² about the pivot) on a massless axle, and the spin never decays. The Euler-angle equations use the exactly conserved L₃ and L_z, integrated with RK4 at steps of 0.5 ms or less (shorter for fast spins and near the poles, where φ̇ grows as 1/sin²θ); energy drifts by less than 10⁻⁵ of mgl per minute even in extreme settings. The nutation band, period and mean precession come from the cubic’s roots and an exponentially convergent quadrature, and match the simulation to about 10⁻⁷. The spokes are drawn slowed, since the real spin (up to 3,800 rpm) would alias at 60 frames per second.',
      ],
      experiments: [
        {
          title: 'Who Wins the Race?',
          prompt:
            'In Rolling Race, predict the finishing order and run the default race. Then change the mass and the radius. Finally set the angle to 55°, and then to 60°, keeping μs = 0.6 and μk = 0.4.',
          takeaway:
            'On the 6 m ramp at 15°, the frictionless block wins in 2.17 s, then the solid sphere (2.57 s), cylinder (2.66 s), hollow sphere (2.81 s) and hoop (3.07 s): t ∝ √(1 + β), whatever the mass or size. The further out the mass, the more of the falling energy goes into spinning. A hoop needs μs ≥ ½ tan θ to roll, so with μs = 0.6 it skids above 50.2°. At 55° the skidding hoop (1.440 s) just beats the rolling solid sphere (1.446 s), because kinetic friction holds it back less than the grip it needed. At 60° the hollow sphere skids too, and the two finish together in 1.355 s: a skidding body’s time does not depend on its shape.',
        },
        {
          title: 'Pull In, Spin Up',
          prompt:
            'On the Spinning Platform, press Pull Weights In and watch ω, K and the work done by your arms, then push the weights out again. Then go to Clutch and try Drop a still disk and Equal & opposite.',
          takeaway:
            'Pulling two 2 kg weights from 0.8 m to 0.15 m cuts I from 3.56 to 1.09 kg·m², so ω rises 3.27 times, from 2.0 to 6.53 rad/s, while L stays at 7.12 kg·m²/s. The energy grows from 7.1 J to 23.3 J: your arms do 16.1 J of work, against a pull that peaks at 16.5 N per weight near r = 0.29 m. In the clutch the friction is internal, so L is still conserved but energy is not. A still disk of equal inertia halves the speed (20 → 10 rad/s) and half of the 160 J becomes heat within 4.0 s. Equal and opposite spins stop dead, and all 180 J becomes heat.',
        },
        {
          title: 'Why Doesn’t the Gyroscope Fall?',
          prompt:
            'In Gyroscope, start with Steady precession, then try Let go, Push back and Push forward while watching the inset. Then change the spin to 160 and to 40 rad/s, and change the rotor mass.',
          takeaway:
            'Spinning at 80 rad/s and tilted 55°, the rotor precesses steadily at 3.51 rad/s, one turn every 1.8 s (the fast-top formula mgl/I₃ω_s gives 3.07 rad/s). Let go from rest, it first dips to 78.1° and bobs back every 0.448 s, tracing cusps and precessing at 3.20 rad/s on average. Pushed back it loops; pushed forward it waves. At 160 rad/s the precession slows to 1.58 rad/s and the dip shrinks to under 5°. Below 53 rad/s there is no steady precession at 55°: at 40 rad/s the released rotor swings down to 122° before coming back. Changing the mass changes nothing, because the torque and the angular momentum are both proportional to m.',
        },
      ],
    },
  },
  {
    id: 'photoelectric-blackbody',
    title: 'Photons: The Photoelectric Effect & Blackbody Radiation',
    subtitle:
      'Shine light of any colour and brightness on a metal and measure the electrons it frees, find Planck’s constant from a Millikan plot, then heat a blackbody from the cosmic background to a blue star and watch classical physics fail.',
    domain: 'quantum',
    level: 'HS / University',
    status: 'ready',
    phase: 'Phase 18',
    tags: ['Photoelectric Effect', 'Planck’s Constant', 'Blackbody Spectrum', 'Ultraviolet Catastrophe'],
    equationPreview: 'eV_s = hf - \\phi, \\qquad B_\\lambda = \\frac{2hc^2}{\\lambda^5}\\,\\frac{1}{e^{hc/\\lambda kT} - 1}',
    summary:
      'A vacuum phototube with seven cathode metals, a monochromator and mercury lines, a retarding voltage and a noisy picoammeter: find each stopping voltage and measure h from the slope of a Millikan plot. Then the Planck spectrum from 2.7 K to 40,000 K, against the Rayleigh–Jeans and Wien laws, with true blackbody colours and photons sampled one by one.',
    component: lab(() => import('./photoelectric-blackbody'), 'PhotoelectricBlackbodyLab'),
    theory: {
      overview:
        'Two experiments forced physics to accept that light comes in lumps. A hot object’s glow, blackbody radiation, has a spectrum that classical physics could not explain: sharing energy equally among all the possible light waves in a cavity predicts infinitely much ultraviolet. In 1900 Planck fixed this by letting light of frequency f be emitted only in packets of energy hf, so the high-frequency waves, each needing a large packet, are almost never excited. In 1905 Einstein took the packets literally to explain the photoelectric effect: light frees electrons from a metal only if its frequency is high enough, however bright it is, and the fastest electrons’ energy rises with frequency, not brightness. Each photon gives all its energy hf to one electron, which needs at least the work function φ to escape. Millikan, who set out to disprove the idea, confirmed Einstein’s equation in 1916 and measured h from it.',
      equations: [
        {
          label: 'Einstein’s Photoelectric Equation',
          latex: '\\begin{gathered} K_{\\max} = hf - \\phi = eV_s \\\\ f_0 = \\frac{\\phi}{h}, \\qquad \\lambda_0 = \\frac{hc}{\\phi} \\end{gathered}',
          explanation:
            'A photon gives its whole energy hf to one electron. The most energetic electrons come from the top of the metal’s electron sea, and leave with hf − φ. A retarding voltage V_s that stops even these measures K_max. Below the threshold frequency f₀ nothing escapes, however bright the light.',
        },
        {
          label: 'Brightness Sets the Current',
          latex: '\\begin{gathered} I_{\\text{sat}} = e\\,Y\\,\\frac{P}{hf}, \\qquad \\frac{I(V)}{I_{\\text{sat}}} = \\left(\\frac{K_{\\max} - e|V|}{K_{\\max}}\\right)^2 \\end{gathered}',
          explanation:
            'More power means more photons per second, so more electrons, each with the same energies: the current grows but the stopping voltage does not move. Y is the yield (electrons per photon). For flat electrodes the current falls quadratically to zero at V_s, so √I against V is a straight line, a far better way to find V_s than looking for zero in a noisy reading.',
        },
        {
          label: 'Planck’s Law',
          latex: '\\begin{gathered} B_\\lambda = \\frac{2hc^2}{\\lambda^5}\\,\\frac{1}{e^{hc/\\lambda kT} - 1} \\\\ \\text{classical: } B_\\lambda = \\frac{2ckT}{\\lambda^4} \\to \\infty \\text{ as } \\lambda \\to 0 \\end{gathered}',
          explanation:
            'The number of possible light waves (modes) in a cavity grows as f². Classically each mode holds kT of energy, so the total diverges: the ultraviolet catastrophe. With energy in packets of hf, a mode holds on average hf/(e^(hf/kT) − 1), which is kT for hf ≪ kT but dies away exponentially once hf ≫ kT.',
        },
        {
          label: 'Wien and Stefan–Boltzmann',
          latex: '\\begin{gathered} \\lambda_{\\max} T = b = 2.898\\ \\text{mm·K} \\\\ M = \\sigma T^4, \\qquad \\sigma = \\frac{2\\pi^5 k^4}{15 h^3 c^2} = 5.670 \\times 10^{-8}\\ \\text{W m}^{-2}\\text{K}^{-4} \\end{gathered}',
          explanation:
            'Hotter bodies peak at shorter wavelengths and radiate far more: doubling T halves λ_max and multiplies the power by 16. Both follow from Planck’s law. The average photon carries 2.70 kT.',
        },
      ],
      assumptions: [
        'Phototube: flat, parallel electrodes at T = 0 (Fowler–DuBridge). An electron needs more energy across the gap than e|V|, so the collected current is I_sat((K_max − e|V|)/K_max)², and any V ≥ 0 collects every electron. Real tubes have curved electrodes, so their current keeps rising a little at positive V; thermal electrons blur the threshold by a few kT (0.03 eV); and the contact potential between the electrodes shifts every stopping voltage by the same amount, which leaves h unchanged. All of these are left out.',
        'Work functions are typical polycrystalline values (Cs 2.1, K 2.29, Na 2.36, Ca 2.87, Mg 3.66, Zn 4.3, Cu 4.7 eV); real surfaces vary by a few tenths of an eV with cleanliness and crystal face. The yield follows Fowler’s (hf − φ)² rise near threshold and levels off at an illustrative 5 × 10⁻⁴ electrons per photon 0.5 eV above it.',
        'The picoammeter adds Gaussian noise of 2 pA to each reading; the shot noise of the photocurrent itself is far smaller here and is ignored. The "wave picture" delay is an order-of-magnitude estimate: an atom-sized absorber (10⁻¹⁹ m²) collecting energy from light spread over a 1 cm² cathode until it has φ. Experiments since 1928 have found no delay at all, down to nanoseconds.',
        'Blackbody: an ideal emitter (emissivity 1). The stars are shown as blackbodies at their effective temperatures, which only roughly matches their real spectra. Colours come from integrating the spectrum against the CIE 1931 colour-matching functions (the Wyman–Sloan–Shirley fit, within 0.002 in chromaticity of the Planckian locus) and converting to sRGB; brightness is shown on a log scale from the Draper point (798 K, a dull red glow in the dark) up. Single-wavelength beam colours are an approximation, since pure spectral colours lie outside what a screen can show.',
      ],
      experiments: [
        {
          title: 'Colour, Not Brightness',
          prompt:
            'With a sodium cathode, shine the green mercury line (546.1 nm) at full power, then the violet line (404.7 nm). With violet, sweep V at 1 µW and again at 100 µW and compare the curves. Then compare the wave-picture delay at 100 µW and at 10 nW.',
          takeaway:
            'Sodium needs 2.36 eV, so its threshold is 525 nm: green photons (2.27 eV) free nothing, however bright the light. Violet photons carry 3.06 eV, so electrons leave with up to 0.70 eV and a retarding 0.70 V stops them all, at 10 nW and at 100 µW alike. A hundred times the power gives a hundred times the current (16 nA instead of 0.16 nA), with the same stopping voltage. A wave would take 4 s at 100 µW, and over 10 hours at 10 nW, to pour 2.36 eV into one atom, yet the electrons appear at once.',
        },
        {
          title: 'Measure Planck’s Constant',
          prompt:
            'For each mercury line that frees electrons from sodium, sweep V. Record the voltage where the current first looks like zero, and also the √I extrapolation (turn on Plot √I to see the straight line). Compare the two values of h from the Millikan plot.',
          takeaway:
            'Six lines (253.7 to 435.8 nm) free electrons, with stopping voltages from 2.53 V down to 0.48 V on a line of slope h/e. Reading "where it hits zero" gives h ≈ 6.1 × 10⁻³⁴ J·s, about 8 % low: the current dies away quadratically, so the last stretch of the curve hides in the 2 pA noise, and the hidden part grows with the stopping voltage. Extrapolating √I avoids that and gives h within about 0.3 % of 6.626 × 10⁻³⁴ J·s. The intercept gives φ ≈ 2.36 eV and a threshold of 5.7 × 10¹⁴ Hz. A different metal gives a parallel line: same h, different φ.',
        },
        {
          title: 'The Ultraviolet Catastrophe',
          prompt:
            'Step through the sources from the cosmic background to Rigel with Rayleigh–Jeans on. Note λ_max, the visible share and the total power. Pin the Sun and the light bulb to compare them, then look at the energy-per-mode chart.',
          takeaway:
            'The Sun (5772 K) peaks at 502 nm and puts 44 % of its power into visible light. A 2700 K filament peaks at 1.07 µm and only 7 % is visible, which is why incandescent bulbs waste so much energy. Skin at 307 K peaks at 9.4 µm, the band thermal cameras use, and the cosmic background peaks at 1.06 mm, in microwaves. The classical curve agrees at long wavelengths but is 28.7 times too high at the peak and infinite in total. Planck’s packets freeze out the high-frequency modes: a mode with hf = 10 kT holds only 0.045 % of kT.',
        },
      ],
    },
  },
];

export function getSimulationById(id: string): SimulationEntry | undefined {
  return SIMULATIONS.find((s) => s.id === id);
}
