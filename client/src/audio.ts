// Synthesised cues (no third-party audio assets): short, low, restrained.
type Cue = 'phase' | 'reveal' | 'contract' | 'confirm' | 'announce' | 'end';
let ctx: AudioContext | null = null;
export const audioPrefs = {
  get volume() { return Number(localStorage.getItem('quorum.vol') ?? 0.5); },
  set volume(v: number) { localStorage.setItem('quorum.vol', String(v)); },
  get muted() { return localStorage.getItem('quorum.mute') === '1'; },
  set muted(m: boolean) { localStorage.setItem('quorum.mute', m ? '1' : '0'); },
};
const NOTES: Record<Cue, [number, number, number][]> = {
  phase: [[196, 0, 0.5], [293.7, 0.06, 0.6]],
  reveal: [[146.8, 0, 0.9], [220, 0.12, 0.9], [329.6, 0.24, 1.1]],
  contract: [[392, 0, 0.35], [587.3, 0.08, 0.5]],
  confirm: [[523.3, 0, 0.18]],
  announce: [[440, 0, 0.25], [440, 0.14, 0.25]],
  end: [[130.8, 0, 1.6], [196, 0.2, 1.6], [261.6, 0.4, 1.8], [392, 0.6, 2]],
};
export function cue(c: Cue) {
  if (audioPrefs.muted || audioPrefs.volume <= 0) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    const t0 = ctx.currentTime + 0.01;
    for (const [f, at, dur] of NOTES[c]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + at);
      g.gain.linearRampToValueAtTime(0.09 * audioPrefs.volume, t0 + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t0 + at); o.stop(t0 + at + dur + 0.05);
    }
  } catch { /* audio unavailable */ }
}
