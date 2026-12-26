// Synthesised sound effects, so there are no audio files to license.
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  volume = 0.8;

  /** Must be called from a touch or click. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  setVolume(v: number) { this.volume = v; if (this.ctx) this.master.gain.value = v; }

  private burst(freq: number, dur: number, gain: number, pan = 0) {
    const ctx = this.ctx;
    if (!ctx || gain < 0.004) return;
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createStereoPanner();
    src.buffer = this.noise;
    f.type = 'lowpass';
    f.frequency.value = freq;
    g.gain.value = gain;
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    p.pan.value = Math.max(-1, Math.min(1, pan));
    src.connect(f).connect(g).connect(p).connect(this.master);
    src.start(0, Math.random() * 0.5);
    src.stop(ctx.currentTime + dur);
  }
  private tone(freq: number, dur: number, gain: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = freq;
    g.gain.value = gain;
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    o.connect(g).connect(this.master);
    o.start();
    o.stop(ctx.currentTime + dur);
  }

  shot(weapon: string, dist: number, pan: number) {
    const heavy = weapon === 'sniper' || weapon === 'shotgun' || weapon === 'magnum';
    const near = 1 / (1 + dist / 18);
    this.burst(weapon === 'fists' ? 700 : (heavy ? 1800 : 3500) * (0.3 + 0.7 * near), heavy ? 0.35 : 0.13, (heavy ? 0.6 : 0.35) * near, pan);
    if (heavy) this.tone(90, 0.2, 0.3 * near);
  }
  boom(dist: number) { const n = 1 / (1 + dist / 30); this.burst(600, 0.9, 0.9 * n); this.tone(55, 0.6, 0.5 * n); }
  step(run: boolean) { this.burst(500, 0.07, run ? 0.09 : 0.05); }
  pickup() { this.tone(660, 0.08, 0.15); setTimeout(() => this.tone(990, 0.1, 0.12), 60); }
  hit(head: boolean) { this.tone(head ? 1500 : 900, head ? 0.14 : 0.06, 0.18); }
  hurt() { this.burst(900, 0.15, 0.3); }
  beep() { this.tone(520, 0.3, 0.2); }
}
