/**
 * Minimal Web Audio player for the lab's rendered sounds. The AudioContext is created on the first
 * play (browsers only allow audio after a user gesture), and every buffer comes from physics.ts,
 * so what you hear is the same solution that is drawn.
 */
/**
 * Every buffer is rendered at this rate. An AudioBuffer keeps its own rate and the browser
 * resamples it to the device, so the pitch is right whatever rate the AudioContext runs at.
 */
export const SAMPLE_RATE = 48000;

export interface SoundPlayer {
  play(samples: Float32Array, onEnded?: () => void): void;
  stop(): void;
  dispose(): void;
}

type AudioContextCtor = typeof AudioContext;

export function createSoundPlayer(): SoundPlayer {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let current: AudioBufferSourceNode | null = null;

  const Ctor: AudioContextCtor | undefined =
    typeof window === 'undefined'
      ? undefined
      : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext);

  const ensure = (): AudioContext | null => {
    if (!Ctor) return null;
    if (!ctx) {
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  };

  const stop = () => {
    if (!current) return;
    const node = current;
    current = null;
    node.onended = null;
    try {
      node.stop();
    } catch {
      // already stopped
    }
    node.disconnect();
  };

  return {
    play(samples, onEnded) {
      if (samples.length === 0) return;
      const ac = ensure();
      if (!ac || !master) return;
      stop();
      const buffer = ac.createBuffer(1, samples.length, SAMPLE_RATE);
      buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
      const src = ac.createBufferSource();
      src.buffer = buffer;
      src.connect(master);
      src.onended = () => {
        if (current === src) current = null;
        onEnded?.();
      };
      current = src;
      src.start();
    },
    stop,
    dispose() {
      stop();
      if (ctx) void ctx.close();
      ctx = null;
      master = null;
    },
  };
}
