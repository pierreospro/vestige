// Procedural audio. No files: filtered noise for wind and rain, a low pad for
// tension, and short synthesised transients for hits, steps and groans.
//
// The context starts on the first user gesture (browsers refuse otherwise), so
// `unlock()` is called from the Begin button.

export class Audio {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private windGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private padGain: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private stepAt = 0;
  private groanAt = 0;
  enabled = true;

  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    try {
      const AC: typeof AudioContext = (window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
      const ctx = new AC();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = 0.55;
      master.connect(ctx.destination);
      this.master = master;

      // one second of white noise, reused by every noise voice
      const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buf;

      // wind: looping noise through a low pass, slowly breathing
      const wind = ctx.createBufferSource();
      wind.buffer = buf;
      wind.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 480;
      const wg = ctx.createGain();
      wg.gain.value = 0.09;
      wind.connect(lp).connect(wg).connect(master);
      wind.start();
      this.windGain = wg;

      // rain: brighter noise, gated by weather
      const rain = ctx.createBufferSource();
      rain.buffer = buf;
      rain.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 1200;
      const rg = ctx.createGain();
      rg.gain.value = 0;
      rain.connect(hp).connect(rg).connect(master);
      rain.start();
      this.rainGain = rg;

      // pad: two detuned sines a fifth apart, very quiet
      const pad = ctx.createGain();
      pad.gain.value = 0.035;
      pad.connect(master);
      for (const [f, d] of [[55, 0], [82.4, 4]] as const) {
        const o = ctx.createOscillator();
        o.type = "sine";
        o.frequency.value = f;
        o.detune.value = d;
        const g = ctx.createGain();
        g.gain.value = 0.5;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.06 + f / 4000;
        const lg = ctx.createGain();
        lg.gain.value = 0.3;
        lfo.connect(lg).connect(g.gain);
        o.connect(g).connect(pad);
        o.start();
        lfo.start();
      }
      this.padGain = pad;
    } catch {
      this.enabled = false;
    }
  }

  setWeather(kind: string, intensity: number): void {
    if (!this.ctx || !this.rainGain) return;
    const t = this.ctx.currentTime;
    const target = kind === "rain" ? 0.05 + intensity * 0.1 : kind === "storm" ? 0.16 : 0;
    this.rainGain.gain.setTargetAtTime(target, t, 1.2);
    this.windGain?.gain.setTargetAtTime(kind === "storm" ? 0.16 : kind === "fog" ? 0.05 : 0.09, t, 1.5);
  }

  tension(v: number): void {
    if (!this.ctx || !this.padGain) return;
    this.padGain.gain.setTargetAtTime(0.02 + v * 0.055, this.ctx.currentTime, 1.5);
  }

  step(running: boolean): void {
    if (!this.ctx || !this.noise || !this.master) return;
    const now = this.ctx.currentTime;
    if (now - this.stepAt < (running ? 0.22 : 0.42)) return;
    this.stepAt = now;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 240 + Math.random() * 140;
    bp.Q.value = 0.7;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(running ? 0.16 : 0.07, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    src.connect(bp).connect(g).connect(this.master);
    src.start(now, Math.random() * 0.5, 0.16);
  }

  hit(heavy: boolean): void {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(heavy ? 130 : 96, now);
    o.frequency.exponentialRampToValueAtTime(38, now + 0.18);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(heavy ? 0.4 : 0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 0.26);
    if (this.noise) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 900;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.18, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      src.connect(bp).connect(ng).connect(this.master);
      src.start(now, 0, 0.12);
    }
  }

  shot(): void {
    if (!this.ctx || !this.master || !this.noise) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.5, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(3200, now);
    lp.frequency.exponentialRampToValueAtTime(300, now + 0.4);
    src.connect(lp).connect(g).connect(this.master);
    src.start(now, 0, 0.45);
  }

  groan(near: number): void {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    if (now - this.groanAt < 3.5) return;
    this.groanAt = now;
    const o = this.ctx.createOscillator();
    o.type = "sawtooth";
    const base = 62 + Math.random() * 40;
    o.frequency.setValueAtTime(base, now);
    o.frequency.linearRampToValueAtTime(base * 0.8, now + 1.1);
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 420;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(0.05 + near * 0.12, now + 0.25);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.3);
    o.connect(lp).connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 1.4);
  }

  heart(): void {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    for (const [t, amp] of [[0, 0.16], [0.18, 0.1]] as const) {
      const o = this.ctx.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(56, now + t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, now + t);
      g.gain.linearRampToValueAtTime(amp, now + t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + t + 0.22);
      o.connect(g).connect(this.master);
      o.start(now + t);
      o.stop(now + t + 0.24);
    }
  }

  ui(kind: "open" | "close" | "take" | "craft" = "open"): void {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = "triangle";
    const f = kind === "take" ? 660 : kind === "craft" ? 520 : kind === "close" ? 300 : 420;
    o.frequency.setValueAtTime(f, now);
    o.frequency.exponentialRampToValueAtTime(f * 0.8, now + 0.09);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.05, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    o.connect(g).connect(this.master);
    o.start(now);
    o.stop(now + 0.14);
  }
}
