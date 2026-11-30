/**
 * Geiger-counter clicks through Web Audio. The AudioContext is created when the sound is switched
 * on (browsers only allow audio after a user gesture); each detected count schedules one short
 * click at its own time within the frame, so the rhythm of the clicks is the rhythm of the decays.
 */
type AudioContextCtor = typeof AudioContext;

export interface Geiger {
  /** Start (or resume) audio; call from a click handler */
  enable(): void;
  disable(): void;
  /** Schedule a click `delay` seconds from now (ignored while disabled) */
  click(delay: number): void;
  dispose(): void;
}

/** At most this many clicks per call batch, so a hot source does not flood the audio graph */
export const MAX_CLICKS_PER_FRAME = 40;

export function createGeiger(): Geiger {
  let ctx: AudioContext | null = null;
  let out: GainNode | null = null;
  let buffer: AudioBuffer | null = null;
  let on = false;

  const Ctor: AudioContextCtor | undefined =
    typeof window === 'undefined'
      ? undefined
      : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext);

  return {
    enable() {
      if (!Ctor) return;
      if (!ctx) {
        ctx = new Ctor();
        out = ctx.createGain();
        out.gain.value = 0.35;
        out.connect(ctx.destination);
        // 4 ms burst of decaying noise: the avalanche in a Geiger–Müller tube is that short
        const n = Math.round(ctx.sampleRate * 0.004);
        buffer = ctx.createBuffer(1, n, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        let seed = 12345;
        for (let i = 0; i < n; i++) {
          seed = (seed * 1103515245 + 12345) & 0x7fffffff;
          data[i] = ((seed / 0x7fffffff) * 2 - 1) * Math.exp(-i / (n / 5));
        }
      }
      if (ctx.state === 'suspended') void ctx.resume();
      on = true;
    },
    disable() {
      on = false;
    },
    click(delay) {
      if (!on || !ctx || !out || !buffer || ctx.state !== 'running') return;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(out);
      src.start(ctx.currentTime + Math.max(0, delay));
    },
    dispose() {
      on = false;
      if (ctx) void ctx.close();
      ctx = null;
      out = null;
      buffer = null;
    },
  };
}
