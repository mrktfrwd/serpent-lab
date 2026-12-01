/**
 * SERPENT LAB — procedural soundscape (WebAudio, no sample files): the gorge you walk through should sound like one.
 *
 *  - River: brown noise through a gurgle filter bank, spatialised at the nearest point of the channel (HRTF panner),
 *    louder near the water; a brighter riffle layer over the shoal.
 *  - Forest bed: canopy wind (slow-gusting band-passed noise), Paleocene insects (katydid-like trills and cricket
 *    pulses, sparse, each from a fixed place in the forest), canopy drips (short pitched pings at random spots).
 *  - Body: footsteps by surface (mud squelch, litter crunch, water slosh), wading drag, the duck-under muffle.
 *  - Creatures: croc hiss while it struggles, scale rasp of the snake's body sliding when it moves near the listener.
 * Starts on the first user gesture (browsers require one); M mutes. Every level is a smoothed parameter, so nothing
 * clicks when the walker moves or ducks.
 */
import { Vector3 } from 'three';

export interface AudioWorld {
  riverDist: (x: number, z: number) => { d: number; x: number; z: number };   // nearest water point + distance
  riffle: { x: number; z: number };
  /** brink of the downstream falls, if the gorge has one */
  falls?: { x: number; y: number; z: number };
}

type Surface = 'mud' | 'litter' | 'water';

export class Soundscape {
  ctx: AudioContext | null = null;
  muted = false;
  private master!: GainNode;
  private muffle!: BiquadFilterNode;
  private riverPan!: PannerNode;
  private riverGain!: GainNode;
  private riffleGain!: GainNode;
  private windGain!: GainNode;
  private windFilt!: BiquadFilterNode;
  private wadeGain!: GainNode;
  private hissGain!: GainNode;
  private hissPan!: PannerNode;
  private rasp!: GainNode;
  private raspPan!: PannerNode;
  private noise!: AudioBuffer;
  private fallsGain: GainNode | null = null;
  private nextInsect = 0;
  private nextDrip = 0;
  private t = 0;
  private readonly insects: { p: Vector3; kind: number; f: number }[] = [];

  constructor(private readonly world: AudioWorld) {}

  /** call from a user gesture */
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = this.muted ? 0 : 0.8 * this.volume;
    this.muffle = ctx.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 18000; this.muffle.Q.value = 0.5;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3;
    this.muffle.connect(this.master).connect(comp).connect(ctx.destination);
    // 4 s of noise (white), shared by every source
    const n = ctx.sampleRate * 4;
    this.noise = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;

    // river: brown-ish noise (lowpass) with gurgle peaks, HRTF-panned at the nearest water
    this.riverPan = this.panner(); this.riverGain = ctx.createGain(); this.riverGain.gain.value = 0;
    const rSrc = this.loop(); const rLp = this.filt('lowpass', 900, 0.4);
    const g1 = this.filt('peaking', 320, 2, 6), g2 = this.filt('peaking', 760, 3, 4);
    rSrc.connect(rLp).connect(g1).connect(g2).connect(this.riverGain).connect(this.riverPan).connect(this.muffle);
    // gurgle: the peak frequencies wander
    this.lfo(g1.frequency, 0.37, 90); this.lfo(g2.frequency, 0.61, 220);
    // riffle over the shoal: brighter
    this.riffleGain = ctx.createGain(); this.riffleGain.gain.value = 0;
    const fSrc = this.loop(); const fBp = this.filt('bandpass', 2400, 0.8);
    const fPan = this.panner(); fPan.positionX.value = this.world.riffle.x; fPan.positionY.value = 0; fPan.positionZ.value = this.world.riffle.z;
    fSrc.connect(fBp).connect(this.riffleGain).connect(fPan).connect(this.muffle);
    this.lfo(fBp.frequency, 0.9, 500);
    // canopy wind: band-passed, slow gusts
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0.05;
    this.windFilt = this.filt('bandpass', 520, 0.6);
    this.loop().connect(this.windFilt).connect(this.windGain).connect(this.muffle);
    this.lfo(this.windFilt.frequency, 0.07, 260);
    if (this.world.falls) {
      const f = this.world.falls;
      this.fallsGain = ctx.createGain(); this.fallsGain.gain.value = 0;
      const pan = this.panner(); pan.refDistance = 8; pan.rolloffFactor = 0.7;
      pan.positionX.value = f.x; pan.positionY.value = f.y; pan.positionZ.value = f.z;
      const roar = this.loop(), hiss = this.loop();
      const lp = this.filt('lowpass', 380, 0.6), bp = this.filt('bandpass', 1600, 0.55);
      const hissG = ctx.createGain(); hissG.gain.value = 0.35;
      roar.connect(lp).connect(this.fallsGain);
      hiss.connect(bp).connect(hissG).connect(this.fallsGain);
      this.fallsGain.connect(pan).connect(this.muffle);
    }
    // wading drag (filtered noise, level follows speed in water)
    this.wadeGain = ctx.createGain(); this.wadeGain.gain.value = 0;
    this.loop().connect(this.filt('bandpass', 1300, 0.9)).connect(this.wadeGain).connect(this.muffle);
    // croc hiss
    this.hissGain = ctx.createGain(); this.hissGain.gain.value = 0; this.hissPan = this.panner();
    this.loop().connect(this.filt('highpass', 2600, 0.7)).connect(this.hissGain).connect(this.hissPan).connect(this.muffle);
    // snake scale rasp
    this.rasp = ctx.createGain(); this.rasp.gain.value = 0; this.raspPan = this.panner();
    this.loop().connect(this.filt('bandpass', 3400, 1.4)).connect(this.rasp).connect(this.raspPan).connect(this.muffle);
    // insect places: fixed spots in the forest on both banks
    for (let i = 0; i < 14; i++) {
      const a = i * 2.39996, r = 8 + (i % 5) * 4.5;
      this.insects.push({ p: new Vector3(Math.cos(a) * r, 1 + (i % 3), Math.sin(a) * r - 4), kind: i % 3, f: 3800 + (i * 431) % 2600 });
    }
  }

  /** master volume 0..1 (pause-menu setting) */
  volume = 1;
  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8 * this.volume, this.ctx.currentTime, 0.08);
  }
  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.ctx && !this.muted) this.master.gain.setTargetAtTime(0.8 * this.volume, this.ctx.currentTime, 0.05);
  }

  /** per frame. listener = eye, fwd = look dir; state of the walker and creatures */
  update(dt: number, eye: Vector3, fwd: Vector3, s: {
    underwater: boolean; wadeSpeed: number; crocStruggle: number; croc: Vector3 | null; snakeNear: Vector3 | null; snakeSpeed: number;
  }) {
    const ctx = this.ctx; if (!ctx) return;
    this.t += dt;
    const now = ctx.currentTime, L = ctx.listener;
    if (L.positionX) {
      L.positionX.setTargetAtTime(eye.x, now, 0.03); L.positionY.setTargetAtTime(eye.y, now, 0.03); L.positionZ.setTargetAtTime(eye.z, now, 0.03);
      L.forwardX.setTargetAtTime(fwd.x, now, 0.03); L.forwardY.setTargetAtTime(fwd.y, now, 0.03); L.forwardZ.setTargetAtTime(fwd.z, now, 0.03);
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    }
    // river at the nearest water point; louder the closer (and a bed of it everywhere in the gorge)
    const rv = this.world.riverDist(eye.x, eye.z);
    this.riverPan.positionX.setTargetAtTime(rv.x, now, 0.1); this.riverPan.positionY.setTargetAtTime(0, now, 0.1); this.riverPan.positionZ.setTargetAtTime(rv.z, now, 0.1);
    this.riverGain.gain.setTargetAtTime(0.10 + 0.55 / (1 + rv.d * 0.35), now, 0.2);
    const rd = Math.hypot(eye.x - this.world.riffle.x, eye.z - this.world.riffle.z);
    this.riffleGain.gain.setTargetAtTime(0.25 / (1 + rd * 0.25), now, 0.2);
    if (this.fallsGain && this.world.falls) {
      const f = this.world.falls;
      const d = Math.hypot(eye.x - f.x, eye.y - f.y, eye.z - f.z);
      this.fallsGain.gain.setTargetAtTime(0.5 / (1 + d * 0.085), now, 0.35);
    }
    // wind gusts
    this.windGain.gain.setTargetAtTime(0.035 + 0.035 * (0.5 + 0.5 * Math.sin(this.t * 0.13) * Math.sin(this.t * 0.051)), now, 0.5);
    // under water: everything muffled, the river becomes a rumble
    this.muffle.frequency.setTargetAtTime(s.underwater ? 380 : 18000, now, 0.06);
    this.wadeGain.gain.setTargetAtTime(Math.min(0.3, s.wadeSpeed * 0.22), now, 0.08);
    // croc hiss
    if (s.croc) { this.place(this.hissPan, s.croc); }
    this.hissGain.gain.setTargetAtTime(s.croc ? Math.max(0, s.crocStruggle - 0.3) * 0.5 : 0, now, 0.05);
    // snake scales
    if (s.snakeNear) this.place(this.raspPan, s.snakeNear);
    this.rasp.gain.setTargetAtTime(s.snakeNear ? Math.min(0.25, s.snakeSpeed * 0.18) : 0, now, 0.1);
    // insects: a trill from one of the places every 1.5-5 s
    if (this.t > this.nextInsect && !s.underwater) {
      this.nextInsect = this.t + 1.5 + Math.random() * 3.5;
      const ins = this.insects[Math.floor(Math.random() * this.insects.length)];
      this.trill(ins.p, ins.f, ins.kind);
    }
    // canopy drips
    if (this.t > this.nextDrip) {
      this.nextDrip = this.t + 0.4 + Math.random() * 1.8;
      const a = Math.random() * Math.PI * 2, r = 1.5 + Math.random() * 9;
      this.drip(new Vector3(eye.x + Math.cos(a) * r, eye.y - 1.2, eye.z + Math.sin(a) * r));
    }
  }

  /** a footfall on `surf` at p (strength 0..1) */
  step(p: Vector3, surf: Surface, k: number) {
    const ctx = this.ctx; if (!ctx) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noise; const off = Math.random() * 3.5;
    const g = ctx.createGain(); const pan = this.panner(); this.place(pan, p);
    const f = surf === 'water' ? this.filt('bandpass', 900 + Math.random() * 500, 0.7) : surf === 'litter' ? this.filt('highpass', 1800, 0.6) : this.filt('lowpass', 420, 1.2);
    const dur = surf === 'water' ? 0.38 : surf === 'litter' ? 0.16 : 0.22;
    const amp = (surf === 'water' ? 0.5 : surf === 'litter' ? 0.32 : 0.42) * k;
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(amp, now + 0.012); g.gain.exponentialRampToValueAtTime(0.0005, now + dur);
    src.connect(f).connect(g).connect(pan).connect(this.muffle);
    src.start(now, off, dur + 0.05);
    if (surf === 'litter') {   // a few crackles
      for (let i = 0; i < 3; i++) this.click(p, now + 0.02 + Math.random() * 0.08, 2500 + Math.random() * 3000, 0.05 * k);
    }
  }

  // ---------------------------------------------------------------- helpers
  private panner() {
    const p = this.ctx!.createPanner();
    p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 1.5; p.rolloffFactor = 1.1; p.maxDistance = 80;
    return p;
  }
  private place(p: PannerNode, v: Vector3) {
    const now = this.ctx!.currentTime;
    p.positionX.setTargetAtTime(v.x, now, 0.03); p.positionY.setTargetAtTime(v.y, now, 0.03); p.positionZ.setTargetAtTime(v.z, now, 0.03);
  }
  private loop() {
    const s = this.ctx!.createBufferSource(); s.buffer = this.noise; s.loop = true;
    s.start(0, Math.random() * 3.5);
    return s;
  }
  private filt(type: BiquadFilterType, f: number, q: number, gain = 0) {
    const b = this.ctx!.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = gain;
    return b;
  }
  private lfo(param: AudioParam, hz: number, depth: number) {
    const o = this.ctx!.createOscillator(); o.frequency.value = hz;
    const g = this.ctx!.createGain(); g.gain.value = depth;
    o.connect(g).connect(param); o.start();
  }
  private trill(p: Vector3, f: number, kind: number) {
    const ctx = this.ctx!, now = ctx.currentTime;
    const pan = this.panner(); this.place(pan, p);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
    const am = ctx.createGain(); am.gain.value = 0;
    const out = ctx.createGain(); out.gain.value = 0.035;
    // pulses: katydid-like rasp (fast), cricket chirp (3-5 pulses), long trill
    const pulses = kind === 0 ? 14 : kind === 1 ? 4 : 30;
    const pd = kind === 0 ? 0.03 : kind === 1 ? 0.06 : 0.022;
    for (let i = 0; i < pulses; i++) {
      const t0 = now + i * pd * 1.6;
      am.gain.setValueAtTime(0, t0); am.gain.linearRampToValueAtTime(1, t0 + pd * 0.3); am.gain.linearRampToValueAtTime(0, t0 + pd);
    }
    o.connect(am).connect(out).connect(pan).connect(this.muffle);
    o.start(now); o.stop(now + pulses * pd * 1.6 + 0.05);
  }
  private drip(p: Vector3) {
    const ctx = this.ctx!, now = ctx.currentTime;
    const pan = this.panner(); this.place(pan, p);
    const o = ctx.createOscillator(); o.type = 'sine';
    const f0 = 900 + Math.random() * 900;
    o.frequency.setValueAtTime(f0, now); o.frequency.exponentialRampToValueAtTime(f0 * 1.8, now + 0.05);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0, now); g.gain.linearRampToValueAtTime(0.06, now + 0.004); g.gain.exponentialRampToValueAtTime(0.0003, now + 0.09);
    o.connect(g).connect(pan).connect(this.muffle); o.start(now); o.stop(now + 0.1);
  }
  private click(p: Vector3, t: number, f: number, a: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const b = this.filt('bandpass', f, 3); const g = ctx.createGain(); const pan = this.panner(); this.place(pan, p);
    g.gain.setValueAtTime(a, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.015);
    src.connect(b).connect(g).connect(pan).connect(this.muffle); src.start(t, Math.random() * 3.5, 0.02);
  }
}
