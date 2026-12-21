import type { AudioCue, SoundSystem } from '../types';

type AudioContextCtor = typeof AudioContext;

const PREDATOR_SAMPLE_URLS: Partial<Record<AudioCue, string>> = {
  wolf_howl: './audio/wolf.wav',
  lion_snarl: './audio/lion.wav',
  bear_roar: './audio/bear.wav',
  crow_caw: './audio/crow.wav',
};

export class SoundSystemImpl implements SoundSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private breezeBuffer: AudioBuffer | null = null;
  private vocalDriveCurves = new Map<number, Float32Array<ArrayBuffer>>();
  private sampleBuffers = new Map<AudioCue, AudioBuffer>();
  private sampleLoadPromise: Promise<void> | null = null;

  // Ambient nodes
  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private gustLfo: OscillatorNode | null = null;
  private gustLfoGain: GainNode | null = null;

  private muted = false;
  private altitudeRatio = 0;
  private lastAppliedAlt = -1;
  private ambientReady = false;
  private disposed = false;

  public unlock(): void {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Blocked by browser policy until user gesture
      });
    }
    this.ensureAmbient();
    this.applyAmbient();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, now, 0.03);
    }
  }

  public setAmbient(altitudeRatio: number, _dangerRatio: number): void {
    const alt = Math.max(0, Math.min(1, altitudeRatio));
    if (this.ambientReady && Math.abs(alt - this.lastAppliedAlt) <= 0.012) {
      return;
    }
    this.altitudeRatio = alt;
    this.applyAmbient();
  }

  public play(cue: AudioCue, volume = 1): void {
    if (this.disposed || this.muted) return;
    const vol = Math.max(0, Math.min(1, volume));
    if (vol <= 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running' || !this.masterGain) return;

    const now = ctx.currentTime;
    const useTemp = vol < 0.99;
    const out: AudioNode = useTemp ? ctx.createGain() : this.masterGain;
    if (useTemp) {
      (out as GainNode).gain.value = vol;
      out.connect(this.masterGain);
    }

    let disconnectDelayMs = 2200;

    switch (cue) {
      case 'jump':
        this.playJump(ctx, out, now);
        break;
      case 'land':
        this.playLand(ctx, out, now);
        break;
      case 'eat':
        this.playEat(ctx, out, now);
        break;
      case 'lick':
        this.playLick(ctx, out, now);
        break;
      case 'drink':
        this.playDrink(ctx, out, now);
        break;
      case 'bleat':
        this.playBleat(ctx, out, now, 1);
        break;
      case 'headbutt':
        this.playHeadbutt(ctx, out, now);
        break;
      case 'kiss':
        this.playKiss(ctx, out, now);
        break;
      case 'hump':
        this.playHump(ctx, out, now);
        break;
      case 'kid_born':
        this.playKidBorn(ctx, out, now);
        break;
      case 'wolf_howl': {
        const sample = this.sampleBuffers.get(cue);
        if (sample) {
          this.playSample(ctx, out, now, sample, 0.46, 0.06);
          disconnectDelayMs = Math.max(disconnectDelayMs, Math.ceil((sample.duration + 0.5) * 1000));
        } else if (this.noiseBuffer && this.whiteNoiseBuffer) {
          this.playWolfHowl(ctx, out, now, this.noiseBuffer, this.whiteNoiseBuffer);
        }
        break;
      }
      case 'lion_snarl': {
        const sample = this.sampleBuffers.get(cue);
        if (sample) {
          this.playSample(ctx, out, now, sample, 0.46, 0.06);
          disconnectDelayMs = Math.max(disconnectDelayMs, Math.ceil((sample.duration + 0.5) * 1000));
        } else if (this.noiseBuffer && this.whiteNoiseBuffer) {
          this.playLionSnarl(ctx, out, now, this.noiseBuffer, this.whiteNoiseBuffer);
        }
        break;
      }
      case 'bear_roar': {
        const sample = this.sampleBuffers.get(cue);
        if (sample) {
          this.playSample(ctx, out, now, sample, 0.46, 0.06);
          disconnectDelayMs = Math.max(disconnectDelayMs, Math.ceil((sample.duration + 0.5) * 1000));
        } else if (this.noiseBuffer && this.whiteNoiseBuffer) {
          this.playBearRoar(ctx, out, now, this.noiseBuffer, this.whiteNoiseBuffer);
        }
        break;
      }
      case 'crow_caw': {
        const sample = this.sampleBuffers.get(cue);
        if (sample) {
          this.playSample(ctx, out, now, sample, 0.42, 0.08);
          disconnectDelayMs = Math.max(disconnectDelayMs, Math.ceil((sample.duration + 0.5) * 1000));
        } else if (this.noiseBuffer && this.whiteNoiseBuffer) {
          this.playCrowCaw(ctx, out, now, this.noiseBuffer, this.whiteNoiseBuffer);
        }
        break;
      }
      case 'crow_dizzy':
        this.playCrowDizzy(ctx, out, now);
        break;
      case 'hurt':
        this.playHurt(ctx, out, now);
        break;
      case 'gameover':
        this.playGameOver(ctx, out, now);
        break;
      case 'mineral_rush':
        this.playMineralRush(ctx, out, now);
        break;
    }

    if (useTemp) {
      window.setTimeout(() => {
        try {
          out.disconnect();
        } catch {
          // Ignore already disconnected node
        }
      }, disconnectDelayMs);
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;

    const win = window as unknown as {
      AudioContext?: AudioContextCtor;
      webkitAudioContext?: AudioContextCtor;
    };
    const Ctor = win.AudioContext || win.webkitAudioContext;
    if (!Ctor) return null;

    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.72;
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.noiseBuffer = this.createPinkNoiseBuffer(ctx, 2.5);
      this.whiteNoiseBuffer = this.createWhiteNoiseBuffer(ctx, 2.5);
      this.breezeBuffer = this.createSmoothBreezeBuffer(ctx, 4.0);
      void this.preloadSamples(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  public getLoadedSamples(): string[] {
    return Array.from(this.sampleBuffers.keys());
  }

  public async ensureSamplesLoaded(): Promise<string[]> {
    const ctx = this.ensureContext();
    if (!ctx) return [];
    await this.preloadSamples(ctx);
    return this.getLoadedSamples();
  }

  private preloadSamples(ctx: AudioContext): Promise<void> {
    if (this.sampleLoadPromise) return this.sampleLoadPromise;
    const entries = Object.entries(PREDATOR_SAMPLE_URLS) as Array<[AudioCue, string]>;
    this.sampleLoadPromise = Promise.all(
      entries.map(async ([cue, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const buf = await res.arrayBuffer();
          const decoded = await ctx.decodeAudioData(buf);
          if (!this.disposed) {
            this.sampleBuffers.set(cue, decoded);
          }
        } catch {
          // Graceful fallback to synthesized predator cue
        }
      }),
    ).then(() => undefined);
    return this.sampleLoadPromise;
  }

  private playSample(
    ctx: AudioContext,
    out: AudioNode,
    now: number,
    buffer: AudioBuffer,
    gainLevel: number,
    rateJitter = 0.06,
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = 1 + (Math.random() * 2 - 1) * rateJitter;
    const gain = ctx.createGain();
    gain.gain.value = gainLevel;
    src.connect(gain);
    gain.connect(out);
    src.start(now);
  }

  public async renderCueOffline(
    cue: 'wolf_howl' | 'lion_snarl' | 'bear_roar' | 'crow_caw',
    durationSec = 0.85,
  ): Promise<{ sampleRate: number; samples: number[] }> {
    const sampleRate = 44100;
    const frameCount = Math.ceil(sampleRate * durationSec);
    const offline = new OfflineAudioContext(1, frameCount, sampleRate);
    const master = offline.createGain();
    master.gain.value = 0.72;
    master.connect(offline.destination);

    const pinkBuf = this.createPinkNoiseBuffer(offline, 2.0);
    const whiteBuf = this.createWhiteNoiseBuffer(offline, 2.0);

    if (cue === 'wolf_howl') {
      this.playWolfHowl(offline, master, 0.02, pinkBuf, whiteBuf);
    } else if (cue === 'lion_snarl') {
      this.playLionSnarl(offline, master, 0.02, pinkBuf, whiteBuf);
    } else if (cue === 'bear_roar') {
      this.playBearRoar(offline, master, 0.02, pinkBuf, whiteBuf);
    } else {
      this.playCrowCaw(offline, master, 0.02, pinkBuf, whiteBuf);
    }

    const rendered = await offline.startRendering();
    const channel = rendered.getChannelData(0);
    return { sampleRate: rendered.sampleRate, samples: Array.from(channel) };
  }

  private crossfadeLoop(data: Float32Array, fadeSamples: number): void {
    const len = data.length;
    const n = Math.min(fadeSamples, Math.floor(len / 4));
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const tailIdx = len - n + i;
      const blended = data[tailIdx] * (1 - t) + data[i] * t;
      data[i] = blended;
      data[tailIdx] = blended * (1 - t) + data[tailIdx] * t;
    }
  }

  private createPinkNoiseBuffer(ctx: BaseAudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
      b6 = white * 0.115926;
    }
    this.crossfadeLoop(data, 2048);
    return buffer;
  }

  private createWhiteNoiseBuffer(ctx: BaseAudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.65;
    }
    this.crossfadeLoop(data, 2048);
    return buffer;
  }

  private getVocalDriveCurve(drive: number): Float32Array<ArrayBuffer> {
    const cached = this.vocalDriveCurves.get(drive);
    if (cached) return cached;
    const samples = 512;
    const curve = new Float32Array(samples);
    const norm = Math.tanh(drive * 1.16);
    for (let i = 0; i < samples; i++) {
      const x = (i / (samples - 1)) * 2 - 1;
      curve[i] = Math.tanh(drive * (x + 0.16 * x * x)) / norm;
    }
    this.vocalDriveCurves.set(drive, curve);
    return curve;
  }

  private createPitchJitter(
    ctx: BaseAudioContext,
    whiteBuf: AudioBuffer,
    targetParam: AudioParam,
    startTime: number,
    duration: number,
    cutoffHz: number,
    depthHz: number,
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = whiteBuf;
    src.loop = true;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cutoffHz;
    lp.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.value = depthHz;

    src.connect(lp);
    lp.connect(gain);
    gain.connect(targetParam);
    src.start(startTime, Math.random() * 1.2);
    src.stop(startTime + duration + 0.04);
  }

  private createSmoothBreezeBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Heavy brown/lowpass smoothing for soft warm alpine air with zero hiss/static
    let last = 0;
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.018 * white) / 1.018;
      smooth = smooth * 0.965 + last * 0.035;
      data[i] = smooth * 1.4;
    }
    this.crossfadeLoop(data, 4096);
    return buffer;
  }

  private ensureAmbient(): void {
    if (this.ambientReady || !this.ctx || !this.masterGain || !this.breezeBuffer) return;
    const ctx = this.ctx;

    // 1. Soft warm alpine breeze bed (brown-smoothed, deep lowpass, organic gust LFO)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.breezeBuffer;
    windSrc.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 140;
    windFilter.Q.value = 0.7;

    const gustLfo = ctx.createOscillator();
    gustLfo.type = 'sine';
    gustLfo.frequency.value = 0.11;
    const gustLfoGain = ctx.createGain();
    gustLfoGain.gain.value = 35;
    gustLfo.connect(gustLfoGain);
    gustLfoGain.connect(windFilter.frequency);

    const windGain = ctx.createGain();
    windGain.gain.value = 0.008;

    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(this.masterGain);
    windSrc.start();
    gustLfo.start();

    this.windSource = windSrc;
    this.windFilter = windFilter;
    this.windGain = windGain;
    this.gustLfo = gustLfo;
    this.gustLfoGain = gustLfoGain;
    this.ambientReady = true;
  }

  private applyAmbient(): void {
    if (!this.ctx || !this.ambientReady) return;
    const now = this.ctx.currentTime;
    const alt = this.altitudeRatio;
    this.lastAppliedAlt = alt;

    if (this.windFilter && this.windGain) {
      this.windFilter.frequency.setTargetAtTime(140 + alt * 100, now, 0.3);
      this.windFilter.Q.setTargetAtTime(0.7, now, 0.3);
      this.windGain.gain.setTargetAtTime(0.008 + alt * 0.02, now, 0.35);
    }
  }

  private createNoiseBurst(
    ctx: BaseAudioContext,
    out: AudioNode,
    startTime: number,
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    q: number,
    peakGain: number,
    buffer?: AudioBuffer | null,
  ): void {
    const noiseBuf = buffer ?? this.noiseBuffer;
    if (!noiseBuf) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);
    }
    filter.Q.value = q;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.015, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(startTime, Math.random() * 1.2, duration + 0.02);
  }

  private playJump(ctx: AudioContext, out: AudioNode, now: number): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.14);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.2);

    this.createNoiseBurst(ctx, out, now, 0.1, 'bandpass', 700, 1400, 1.4, 0.06);
  }

  private playLand(ctx: AudioContext, out: AudioNode, now: number): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.11);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.14);

    this.createNoiseBurst(ctx, out, now, 0.09, 'lowpass', 620, 180, 1.1, 0.2);
  }

  private playEat(ctx: AudioContext, out: AudioNode, now: number): void {
    // Three soft crunchy grass-graze bursts
    const offsets = [0, 0.11, 0.22];
    for (let i = 0; i < offsets.length; i++) {
      const t = now + offsets[i];
      this.createNoiseBurst(ctx, out, t, 0.085, 'bandpass', 1500 + i * 280, 900, 1.8, 0.14);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(210 + i * 24, t);
      osc.frequency.exponentialRampToValueAtTime(130, t + 0.06);
      gain.gain.setValueAtTime(0.04, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.08);
    }
  }

  private playLick(ctx: AudioContext, out: AudioNode, now: number): void {
    // Wet playful mineral blip + delicate crystal shimmer
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(740, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.16);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.21);

    // Crystal sparkle harmonics
    [1318.5, 1760].forEach((freq, idx) => {
      const sOsc = ctx.createOscillator();
      const sGain = ctx.createGain();
      const t = now + 0.04 + idx * 0.05;
      sOsc.type = 'sine';
      sOsc.frequency.setValueAtTime(freq, t);
      sGain.gain.setValueAtTime(0.0001, t);
      sGain.gain.linearRampToValueAtTime(0.065, t + 0.015);
      sGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      sOsc.connect(sGain);
      sGain.connect(out);
      sOsc.start(t);
      sOsc.stop(t + 0.3);
    });
  }

  private playDrink(ctx: AudioContext, out: AudioNode, now: number): void {
    // Delicate soft splash noise burst
    this.createNoiseBurst(ctx, out, now, 0.24, 'bandpass', 1750, 720, 1.4, 0.13);

    // Three playful rising resonant sine-blip "glug-glug-glug" water-lapping tones
    const glugs = [
      { offset: 0.0, startFreq: 235, peakFreq: 420 },
      { offset: 0.13, startFreq: 295, peakFreq: 525 },
      { offset: 0.26, startFreq: 365, peakFreq: 660 },
    ];
    for (const glug of glugs) {
      const t = now + glug.offset;
      const dur = 0.115;

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(glug.startFreq, t);
      osc.frequency.exponentialRampToValueAtTime(glug.peakFreq, t + 0.068);
      osc.frequency.exponentialRampToValueAtTime(glug.peakFreq * 0.86, t + dur);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(glug.startFreq * 2.1, t);
      filter.frequency.exponentialRampToValueAtTime(glug.peakFreq * 2.8, t + 0.075);
      filter.Q.value = 5.2;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.18, t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }
  }

  private playBleat(ctx: AudioContext, out: AudioNode, now: number, pitchScale = 1): void {
    // Classic vibrato goat "maa!"
    const dur = 0.36;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const base = 360 * pitchScale;
    osc.frequency.setValueAtTime(base * 0.94, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.12, now + 0.08);
    osc.frequency.exponentialRampToValueAtTime(base * 0.88, now + dur);

    // 7-8 Hz goat vibrato
    const vib = ctx.createOscillator();
    const vibGain = ctx.createGain();
    vib.type = 'sine';
    vib.frequency.setValueAtTime(8.5, now);
    vibGain.gain.setValueAtTime(22 * pitchScale, now);
    vib.connect(vibGain);
    vibGain.connect(osc.frequency);

    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(980 * pitchScale, now);
    formant.frequency.exponentialRampToValueAtTime(1420 * pitchScale, now + 0.1);
    formant.frequency.exponentialRampToValueAtTime(860 * pitchScale, now + dur);
    formant.Q.value = 3.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.03);
    gain.gain.setValueAtTime(0.15, now + dur * 0.65);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(formant);
    formant.connect(gain);
    gain.connect(out);
    osc.start(now);
    vib.start(now);
    osc.stop(now + dur + 0.02);
    vib.stop(now + dur + 0.02);
  }

  private playHeadbutt(ctx: AudioContext, out: AudioNode, now: number): void {
    // Punchy hollow wooden/horn CLACK!
    // 1. Sharp horn click
    const click = ctx.createOscillator();
    const clickFilter = ctx.createBiquadFilter();
    const clickGain = ctx.createGain();
    click.type = 'square';
    click.frequency.setValueAtTime(980, now);
    click.frequency.exponentialRampToValueAtTime(260, now + 0.045);
    clickFilter.type = 'bandpass';
    clickFilter.frequency.setValueAtTime(1350, now);
    clickFilter.Q.value = 2.6;
    clickGain.gain.setValueAtTime(0.32, now);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    click.connect(clickFilter);
    clickFilter.connect(clickGain);
    clickGain.connect(out);
    click.start(now);
    click.stop(now + 0.07);

    // 2. Hollow skull/horn knock body
    const knock = ctx.createOscillator();
    const knockGain = ctx.createGain();
    knock.type = 'triangle';
    knock.frequency.setValueAtTime(280, now);
    knock.frequency.exponentialRampToValueAtTime(88, now + 0.14);
    knockGain.gain.setValueAtTime(0.34, now);
    knockGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    knock.connect(knockGain);
    knockGain.connect(out);
    knock.start(now);
    knock.stop(now + 0.18);

    // 3. Crisp impact snap noise
    this.createNoiseBurst(ctx, out, now, 0.055, 'highpass', 1100, 700, 1.2, 0.28);
  }

  private playKiss(ctx: AudioContext, out: AudioNode, now: number): void {
    // Warm delicate bell chime (major third + fifth)
    const notes = [659.25, 830.61, 987.77];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.075;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  }

  private playHump(ctx: AudioContext, out: AudioNode, now: number): void {
    // Playful gentle rhythmic boop-bleat
    [0, 0.16].forEach((offset, i) => {
      const t = now + offset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const base = i === 0 ? 290 : 350;
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * 1.38, t + 0.06);
      osc.frequency.exponentialRampToValueAtTime(base * 0.92, t + 0.12);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.12, t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  }

  private playKidBorn(ctx: AudioContext, out: AudioNode, now: number): void {
    // Joyful rising pentatonic arpeggio + cute baby goat bleat
    const scale = [523.25, 587.33, 659.25, 783.99, 1046.5];
    scale.forEach((freq, idx) => {
      const t = now + idx * 0.085;
      const osc = ctx.createOscillator();
      const over = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      over.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      over.frequency.setValueAtTime(freq * 2, t);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.14, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);

      const overGain = ctx.createGain();
      overGain.gain.value = 0.25;

      osc.connect(gain);
      over.connect(overGain);
      overGain.connect(gain);
      gain.connect(out);

      osc.start(t);
      over.start(t);
      osc.stop(t + 0.45);
      over.stop(t + 0.45);
    });

    // Sweet high-pitched kid maa
    this.playBleat(ctx, out, now + 0.34, 1.55);
  }

  private playWolfHowl(
    ctx: BaseAudioContext,
    out: AudioNode,
    now: number,
    _pinkBuf: AudioBuffer,
    whiteBuf: AudioBuffer,
  ): void {
    // Full-chested double wolf bark: "WOOF! WOOF!"
    const pitchScale = 0.95 + Math.random() * 0.1;
    const barks = [
      { offset: 0.0, dur: 0.21, startF: 135, peakF: 255, endF: 115 },
      { offset: 0.27, dur: 0.2, startF: 145, peakF: 278, endF: 122 },
    ];

    for (const b of barks) {
      const t = now + b.offset;
      const startF = b.startF * pitchScale;
      const peakF = b.peakF * pitchScale;
      const endF = b.endF * pitchScale;

      // Glottal source: sawtooth + square + noise pitch jitter -> asymmetric waveshaper
      const saw = ctx.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(startF, t);
      saw.frequency.exponentialRampToValueAtTime(peakF, t + 0.022);
      saw.frequency.setValueAtTime(peakF, t + 0.052);
      saw.frequency.exponentialRampToValueAtTime(endF, t + b.dur * 0.9);

      const sq = ctx.createOscillator();
      sq.type = 'square';
      sq.frequency.setValueAtTime(startF * 1.006, t);
      sq.frequency.exponentialRampToValueAtTime(peakF * 1.006, t + 0.022);
      sq.frequency.setValueAtTime(peakF * 1.006, t + 0.052);
      sq.frequency.exponentialRampToValueAtTime(endF * 1.006, t + b.dur * 0.9);

      const sqGain = ctx.createGain();
      sqGain.gain.value = 0.22;

      this.createPitchJitter(ctx, whiteBuf, saw.frequency, t, b.dur, 85, 14);
      this.createPitchJitter(ctx, whiteBuf, sq.frequency, t, b.dur, 85, 14);

      const shaper = ctx.createWaveShaper();
      shaper.curve = this.getVocalDriveCurve(2.6);
      shaper.oversample = '2x';

      // Subtle canine rasp AM on a dedicated upstream node
      const amGain = ctx.createGain();
      amGain.gain.value = 0.84;
      const raspOsc = ctx.createOscillator();
      raspOsc.type = 'sine';
      raspOsc.frequency.value = 34;
      const raspGain = ctx.createGain();
      raspGain.gain.value = 0.14;
      raspOsc.connect(raspGain);
      raspGain.connect(amGain.gain);

      // Full-bodied bark envelope with vowel sustain before closing
      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, t);
      envGain.gain.linearRampToValueAtTime(0.56, t + 0.012);
      envGain.gain.setValueAtTime(0.48, t + 0.075);
      envGain.gain.exponentialRampToValueAtTime(0.0001, t + b.dur);

      // 4 parallel paths: warm chest body + 3 canine formants
      const chest = ctx.createBiquadFilter();
      chest.type = 'lowpass';
      chest.frequency.setValueAtTime(460 * pitchScale, t);
      chest.frequency.exponentialRampToValueAtTime(260 * pitchScale, t + b.dur);
      chest.Q.value = 0.9;
      const chestGain = ctx.createGain();
      chestGain.gain.value = 0.72;

      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.frequency.setValueAtTime(320 * pitchScale, t);
      f1.frequency.exponentialRampToValueAtTime(540 * pitchScale, t + 0.025);
      f1.frequency.exponentialRampToValueAtTime(280 * pitchScale, t + b.dur);
      f1.Q.value = 2.1;
      const f1Gain = ctx.createGain();
      f1Gain.gain.value = 1.1;

      const f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.frequency.setValueAtTime(820 * pitchScale, t);
      f2.frequency.exponentialRampToValueAtTime(1340 * pitchScale, t + 0.025);
      f2.frequency.exponentialRampToValueAtTime(680 * pitchScale, t + b.dur);
      f2.Q.value = 2.3;
      const f2Gain = ctx.createGain();
      f2Gain.gain.value = 0.85;

      const f3 = ctx.createBiquadFilter();
      f3.type = 'bandpass';
      f3.frequency.setValueAtTime(1950 * pitchScale, t);
      f3.frequency.exponentialRampToValueAtTime(1250 * pitchScale, t + b.dur);
      f3.Q.value = 1.8;
      const f3Gain = ctx.createGain();
      f3Gain.gain.value = 0.25;

      saw.connect(shaper);
      sq.connect(sqGain);
      sqGain.connect(shaper);
      shaper.connect(amGain);

      amGain.connect(chest);
      amGain.connect(f1);
      amGain.connect(f2);
      amGain.connect(f3);

      chest.connect(chestGain);
      f1.connect(f1Gain);
      f2.connect(f2Gain);
      f3.connect(f3Gain);
      chestGain.connect(envGain);
      f1Gain.connect(envGain);
      f2Gain.connect(envGain);
      f3Gain.connect(envGain);
      envGain.connect(out);

      saw.start(t);
      sq.start(t);
      raspOsc.start(t);
      saw.stop(t + b.dur + 0.03);
      sq.stop(t + b.dur + 0.03);
      raspOsc.stop(t + b.dur + 0.03);

      // Supportive onset bark air chuff (0..55 ms)
      const chuffSrc = ctx.createBufferSource();
      chuffSrc.buffer = whiteBuf;
      const chuffFilter = ctx.createBiquadFilter();
      chuffFilter.type = 'bandpass';
      chuffFilter.frequency.setValueAtTime(650 * pitchScale, t);
      chuffFilter.frequency.exponentialRampToValueAtTime(1350 * pitchScale, t + 0.02);
      chuffFilter.frequency.exponentialRampToValueAtTime(650 * pitchScale, t + 0.055);
      chuffFilter.Q.value = 1.5;
      const chuffGain = ctx.createGain();
      chuffGain.gain.setValueAtTime(0.0001, t);
      chuffGain.gain.linearRampToValueAtTime(0.14, t + 0.008);
      chuffGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
      chuffSrc.connect(chuffFilter);
      chuffFilter.connect(chuffGain);
      chuffGain.connect(out);
      chuffSrc.start(t, Math.random() * 1.1, 0.075);

      // Closing "-ff" exhale timed at vowel release (105..195 ms)
      this.createNoiseBurst(
        ctx,
        out,
        t + 0.105,
        0.09,
        'bandpass',
        1400 * pitchScale,
        2100 * pitchScale,
        1.4,
        0.09,
        whiteBuf,
      );
    }
  }

  private playLionSnarl(
    ctx: BaseAudioContext,
    out: AudioNode,
    now: number,
    _pinkBuf: AudioBuffer,
    whiteBuf: AudioBuffer,
  ): void {
    // Menacing mountain lion growl-snarl: "GRRRRR-HISS!"
    const dur = 0.56;
    const pitchScale = 0.96 + Math.random() * 0.08;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(154 * pitchScale, now);
    osc1.frequency.exponentialRampToValueAtTime(130 * pitchScale, now + 0.22);
    osc1.frequency.exponentialRampToValueAtTime(86 * pitchScale, now + dur);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(154 * 1.016 * pitchScale, now);
    osc2.frequency.exponentialRampToValueAtTime(130 * 1.016 * pitchScale, now + 0.22);
    osc2.frequency.exponentialRampToValueAtTime(86 * 1.016 * pitchScale, now + dur);
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.5;

    // Biological pitch jitter
    this.createPitchJitter(ctx, whiteBuf, osc1.frequency, now, dur, 85, 12);
    this.createPitchJitter(ctx, whiteBuf, osc2.frequency, now, dur, 85, 12);

    // Layered rolled-R vocal trill FM (29 Hz + 45 Hz)
    const trillA = ctx.createOscillator();
    trillA.type = 'sine';
    trillA.frequency.value = 29;
    const trillAFm = ctx.createGain();
    trillAFm.gain.value = 14;
    trillA.connect(trillAFm);
    trillAFm.connect(osc1.frequency);
    trillAFm.connect(osc2.frequency);

    const trillB = ctx.createOscillator();
    trillB.type = 'sine';
    trillB.frequency.value = 45;
    const trillBFm = ctx.createGain();
    trillBFm.gain.value = 7;
    trillB.connect(trillBFm);
    trillBFm.connect(osc1.frequency);
    trillBFm.connect(osc2.frequency);

    const shaper = ctx.createWaveShaper();
    shaper.curve = this.getVocalDriveCurve(3.0);
    shaper.oversample = '2x';

    // Dedicated upstream rattle AM node (no tail buzz on envGain)
    const amGain = ctx.createGain();
    amGain.gain.value = 0.6;
    const trillAAm = ctx.createGain();
    trillAAm.gain.value = 0.26;
    trillA.connect(trillAAm);
    trillAAm.connect(amGain.gain);
    const trillBAm = ctx.createGain();
    trillBAm.gain.value = 0.14;
    trillB.connect(trillBAm);
    trillBAm.connect(amGain.gain);

    // 3 parallel cougar snarl formants
    const f1 = ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.setValueAtTime(380 * pitchScale, now);
    f1.frequency.exponentialRampToValueAtTime(300 * pitchScale, now + dur);
    f1.Q.value = 2.5;
    const f1Gain = ctx.createGain();
    f1Gain.gain.value = 0.78;

    const f2 = ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.setValueAtTime(1080 * pitchScale, now);
    f2.frequency.exponentialRampToValueAtTime(840 * pitchScale, now + dur);
    f2.Q.value = 2.8;
    const f2Gain = ctx.createGain();
    f2Gain.gain.value = 0.76;

    const f3 = ctx.createBiquadFilter();
    f3.type = 'bandpass';
    f3.frequency.setValueAtTime(2200 * pitchScale, now);
    f3.frequency.exponentialRampToValueAtTime(1650 * pitchScale, now + dur);
    f3.Q.value = 2.0;
    const f3Gain = ctx.createGain();
    f3Gain.gain.value = 0.36;

    // Clean downstream envelope
    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0.0001, now);
    envGain.gain.linearRampToValueAtTime(0.36, now + 0.045);
    envGain.gain.setValueAtTime(0.28, now + dur * 0.58);
    envGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc1.connect(shaper);
    osc2.connect(osc2Gain);
    osc2Gain.connect(shaper);
    shaper.connect(amGain);

    amGain.connect(f1);
    amGain.connect(f2);
    amGain.connect(f3);
    f1.connect(f1Gain);
    f2.connect(f2Gain);
    f3.connect(f3Gain);
    f1Gain.connect(envGain);
    f2Gain.connect(envGain);
    f3Gain.connect(envGain);
    envGain.connect(out);

    // Fused feline hiss/spit layer peaking across middle/second half
    const hissSrc = ctx.createBufferSource();
    hissSrc.buffer = whiteBuf;
    hissSrc.loop = true;
    const hissFilter = ctx.createBiquadFilter();
    hissFilter.type = 'bandpass';
    hissFilter.frequency.setValueAtTime(1250 * pitchScale, now);
    hissFilter.frequency.exponentialRampToValueAtTime(2700 * pitchScale, now + 0.28);
    hissFilter.frequency.exponentialRampToValueAtTime(1350 * pitchScale, now + dur);
    hissFilter.Q.value = 1.2;

    const hissAm = ctx.createGain();
    hissAm.gain.value = 0.82;
    const hissTrill = ctx.createGain();
    hissTrill.gain.value = 0.16;
    trillA.connect(hissTrill);
    hissTrill.connect(hissAm.gain);

    const hissEnv = ctx.createGain();
    hissEnv.gain.setValueAtTime(0.0001, now);
    hissEnv.gain.linearRampToValueAtTime(0.08, now + 0.09);
    hissEnv.gain.linearRampToValueAtTime(0.24, now + 0.28);
    hissEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);

    hissSrc.connect(hissFilter);
    hissFilter.connect(hissAm);
    hissAm.connect(hissEnv);
    hissEnv.connect(out);

    osc1.start(now);
    osc2.start(now);
    trillA.start(now);
    trillB.start(now);
    hissSrc.start(now, Math.random() * 1.1);

    osc1.stop(now + dur + 0.04);
    osc2.stop(now + dur + 0.04);
    trillA.stop(now + dur + 0.04);
    trillB.stop(now + dur + 0.04);
    hissSrc.stop(now + dur + 0.04);
  }

  private playBearRoar(
    ctx: BaseAudioContext,
    out: AudioNode,
    now: number,
    pinkBuf: AudioBuffer,
    whiteBuf: AudioBuffer,
  ): void {
    // Cavernous organic grizzly double growl-grunt: "BRUM — BRUM!"
    const pitchScale = 0.95 + Math.random() * 0.1;
    const grunts = [
      { offset: 0.0, dur: 0.34, startF: 98, peakF: 122, endF: 68 },
      { offset: 0.4, dur: 0.28, startF: 92, peakF: 114, endF: 62 },
    ];

    for (const g of grunts) {
      const t = now + g.offset;
      const startF = g.startF * pitchScale;
      const peakF = g.peakF * pitchScale;
      const endF = g.endF * pitchScale;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.setValueAtTime(startF, t);
      osc1.frequency.exponentialRampToValueAtTime(peakF, t + 0.035);
      osc1.frequency.exponentialRampToValueAtTime(endF, t + g.dur);

      const osc2 = ctx.createOscillator();
      osc2.type = 'sawtooth';
      osc2.frequency.setValueAtTime(startF * 1.015, t);
      osc2.frequency.exponentialRampToValueAtTime(peakF * 1.015, t + 0.035);
      osc2.frequency.exponentialRampToValueAtTime(endF * 1.015, t + g.dur);
      const osc2Gain = ctx.createGain();
      osc2Gain.gain.value = 0.55;

      // Stronger biological pitch jitter for fleshy vocal cords
      this.createPitchJitter(ctx, whiteBuf, osc1.frequency, t, g.dur, 75, 14);
      this.createPitchJitter(ctx, whiteBuf, osc2.frequency, t, g.dur, 75, 14);

      // Gentle irregular vocal-fold FM (no motorboat chug)
      const rattleA = ctx.createOscillator();
      rattleA.type = 'sine';
      rattleA.frequency.value = 22;
      const rattleAFm = ctx.createGain();
      rattleAFm.gain.value = 6;
      rattleA.connect(rattleAFm);
      rattleAFm.connect(osc1.frequency);
      rattleAFm.connect(osc2.frequency);

      const rattleB = ctx.createOscillator();
      rattleB.type = 'sine';
      rattleB.frequency.value = 35;
      const rattleBFm = ctx.createGain();
      rattleBFm.gain.value = 3.5;
      rattleB.connect(rattleBFm);
      rattleBFm.connect(osc1.frequency);
      rattleBFm.connect(osc2.frequency);

      const shaper = ctx.createWaveShaper();
      shaper.curve = this.getVocalDriveCurve(2.8);
      shaper.oversample = '2x';

      // Gentle ~22% AM depth keeps warm throat gravel without engine chugging
      const amGain = ctx.createGain();
      amGain.gain.value = 0.82;
      const rattleAAm = ctx.createGain();
      rattleAAm.gain.value = 0.12;
      rattleA.connect(rattleAAm);
      rattleAAm.connect(amGain.gain);
      const rattleBAm = ctx.createGain();
      rattleBAm.gain.value = 0.06;
      rattleB.connect(rattleBAm);
      rattleBAm.connect(amGain.gain);

      // 3 parallel cavernous bear formants
      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.frequency.setValueAtTime(200 * pitchScale, t);
      f1.frequency.exponentialRampToValueAtTime(310 * pitchScale, t + 0.035);
      f1.frequency.exponentialRampToValueAtTime(175 * pitchScale, t + g.dur);
      f1.Q.value = 2.0;
      const f1Gain = ctx.createGain();
      f1Gain.gain.value = 1.0;

      const f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.frequency.setValueAtTime(520 * pitchScale, t);
      f2.frequency.exponentialRampToValueAtTime(780 * pitchScale, t + 0.035);
      f2.frequency.exponentialRampToValueAtTime(420 * pitchScale, t + g.dur);
      f2.Q.value = 2.3;
      const f2Gain = ctx.createGain();
      f2Gain.gain.value = 0.82;

      const f3 = ctx.createBiquadFilter();
      f3.type = 'bandpass';
      f3.frequency.setValueAtTime(1250 * pitchScale, t);
      f3.frequency.exponentialRampToValueAtTime(880 * pitchScale, t + g.dur);
      f3.Q.value = 1.8;
      const f3Gain = ctx.createGain();
      f3Gain.gain.value = 0.34;

      // Clean downstream envelope
      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, t);
      envGain.gain.linearRampToValueAtTime(0.46, t + 0.03);
      envGain.gain.setValueAtTime(0.36, t + g.dur * 0.56);
      envGain.gain.exponentialRampToValueAtTime(0.0001, t + g.dur);

      osc1.connect(shaper);
      osc2.connect(osc2Gain);
      osc2Gain.connect(shaper);
      shaper.connect(amGain);

      amGain.connect(f1);
      amGain.connect(f2);
      amGain.connect(f3);
      f1.connect(f1Gain);
      f2.connect(f2Gain);
      f3.connect(f3Gain);
      f1Gain.connect(envGain);
      f2Gain.connect(envGain);
      f3Gain.connect(envGain);
      envGain.connect(out);

      // Prominent open-throat bear breath-roar layer
      const throatSrc = ctx.createBufferSource();
      throatSrc.buffer = whiteBuf;
      throatSrc.loop = true;
      const throatFilter = ctx.createBiquadFilter();
      throatFilter.type = 'bandpass';
      throatFilter.frequency.setValueAtTime(360 * pitchScale, t);
      throatFilter.frequency.exponentialRampToValueAtTime(820 * pitchScale, t + 0.05);
      throatFilter.frequency.exponentialRampToValueAtTime(300 * pitchScale, t + g.dur);
      throatFilter.Q.value = 1.1;
      const throatEnv = ctx.createGain();
      throatEnv.gain.setValueAtTime(0.0001, t);
      throatEnv.gain.linearRampToValueAtTime(0.22, t + 0.035);
      throatEnv.gain.setValueAtTime(0.15, t + g.dur * 0.55);
      throatEnv.gain.exponentialRampToValueAtTime(0.0001, t + g.dur);
      throatSrc.connect(throatFilter);
      throatFilter.connect(throatEnv);
      throatEnv.connect(out);

      // Snout huff-snarl breath articulation
      const snoutSrc = ctx.createBufferSource();
      snoutSrc.buffer = whiteBuf;
      snoutSrc.loop = true;
      const snoutFilter = ctx.createBiquadFilter();
      snoutFilter.type = 'bandpass';
      snoutFilter.frequency.setValueAtTime(950 * pitchScale, t + 0.015);
      snoutFilter.frequency.exponentialRampToValueAtTime(1750 * pitchScale, t + 0.06);
      snoutFilter.frequency.exponentialRampToValueAtTime(750 * pitchScale, t + g.dur * 0.85);
      snoutFilter.Q.value = 1.2;
      const snoutEnv = ctx.createGain();
      snoutEnv.gain.setValueAtTime(0.0001, t + 0.015);
      snoutEnv.gain.linearRampToValueAtTime(0.14, t + 0.05);
      snoutEnv.gain.exponentialRampToValueAtTime(0.0001, t + g.dur * 0.85);
      snoutSrc.connect(snoutFilter);
      snoutFilter.connect(snoutEnv);
      snoutEnv.connect(out);

      osc1.start(t);
      osc2.start(t);
      rattleA.start(t);
      rattleB.start(t);
      throatSrc.start(t, Math.random() * 1.1);
      snoutSrc.start(t + 0.015, Math.random() * 1.1);

      osc1.stop(t + g.dur + 0.04);
      osc2.stop(t + g.dur + 0.04);
      rattleA.stop(t + g.dur + 0.04);
      rattleB.stop(t + g.dur + 0.04);
      throatSrc.stop(t + g.dur + 0.04);
      snoutSrc.stop(t + g.dur + 0.04);

      // Soft "B-" chest onset thump (0..50 ms)
      this.createNoiseBurst(
        ctx,
        out,
        t,
        0.05,
        'bandpass',
        180 * pitchScale,
        420 * pitchScale,
        1.0,
        0.18,
        pinkBuf,
      );
    }
  }

  private playCrowCaw(
    ctx: BaseAudioContext,
    out: AudioNode,
    now: number,
    _pinkBuf: AudioBuffer,
    whiteBuf: AudioBuffer,
  ): void {
    // Stylized-natural double crow caw: "CAW! CAW!" with woody nasal formants
    const pitchScale = 0.94 + Math.random() * 0.12;
    const caws = [
      { offset: 0.0, dur: 0.27, fStart: 560, fPeak: 635, fHold: 600, fEnd: 480, f1: 1460, f2: 2150, f3: 3000 },
      { offset: 0.4, dur: 0.29, fStart: 530, fPeak: 600, fHold: 568, fEnd: 452, f1: 1400, f2: 2060, f3: 2900 },
    ];

    for (const c of caws) {
      const t = now + c.offset;
      const fStart = c.fStart * pitchScale;
      const fPeak = c.fPeak * pitchScale;
      const fHold = c.fHold * pitchScale;
      const fEnd = c.fEnd * pitchScale;

      // Dual slightly detuned syrinx oscillators for dry corvid biphonation grit
      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.setValueAtTime(fStart, t);
      osc1.frequency.exponentialRampToValueAtTime(fPeak, t + 0.025);
      osc1.frequency.exponentialRampToValueAtTime(fHold, t + c.dur * 0.62);
      osc1.frequency.exponentialRampToValueAtTime(fEnd, t + c.dur);

      const osc2 = ctx.createOscillator();
      osc2.type = 'sawtooth';
      osc2.frequency.setValueAtTime(fStart * 1.085, t);
      osc2.frequency.exponentialRampToValueAtTime(fPeak * 1.085, t + 0.025);
      osc2.frequency.exponentialRampToValueAtTime(fHold * 1.085, t + c.dur * 0.62);
      osc2.frequency.exponentialRampToValueAtTime(fEnd * 1.085, t + c.dur);
      const osc2Gain = ctx.createGain();
      osc2Gain.gain.value = 0.42;

      this.createPitchJitter(ctx, whiteBuf, osc1.frequency, t, c.dur, 110, 18 * pitchScale);
      this.createPitchJitter(ctx, whiteBuf, osc2.frequency, t, c.dur, 110, 18 * pitchScale);

      const shaper = ctx.createWaveShaper();
      shaper.curve = this.getVocalDriveCurve(2.8);
      shaper.oversample = '2x';

      // Coarse rapid woody rattle AM (~76 Hz) on dedicated upstream node
      const amGain = ctx.createGain();
      amGain.gain.value = 0.72;
      const rattle = ctx.createOscillator();
      rattle.type = 'sawtooth';
      rattle.frequency.value = 74 + Math.random() * 14;
      const rattleDepth = ctx.createGain();
      rattleDepth.gain.value = 0.24;
      rattle.connect(rattleDepth);
      rattleDepth.connect(amGain.gain);

      // 3 tight parallel nasal-woody crow formants
      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.frequency.setValueAtTime(c.f1 * 0.92 * pitchScale, t);
      f1.frequency.exponentialRampToValueAtTime(c.f1 * 1.04 * pitchScale, t + 0.035);
      f1.frequency.exponentialRampToValueAtTime(c.f1 * 0.84 * pitchScale, t + c.dur);
      f1.Q.value = 3.1;
      const f1Gain = ctx.createGain();
      f1Gain.gain.value = 1.25;

      const f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.frequency.setValueAtTime(c.f2 * 0.92 * pitchScale, t);
      f2.frequency.exponentialRampToValueAtTime(c.f2 * 1.04 * pitchScale, t + 0.04);
      f2.frequency.exponentialRampToValueAtTime(c.f2 * 0.82 * pitchScale, t + c.dur);
      f2.Q.value = 3.4;
      const f2Gain = ctx.createGain();
      f2Gain.gain.value = 0.92;

      const f3 = ctx.createBiquadFilter();
      f3.type = 'bandpass';
      f3.frequency.setValueAtTime(c.f3 * 0.94 * pitchScale, t);
      f3.frequency.exponentialRampToValueAtTime(c.f3 * 1.03 * pitchScale, t + 0.05);
      f3.frequency.exponentialRampToValueAtTime(c.f3 * 0.86 * pitchScale, t + c.dur);
      f3.Q.value = 2.7;
      const f3Gain = ctx.createGain();
      f3Gain.gain.value = 0.44;

      // Highpass cuts low human-like chest warmth
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 760;
      hp.Q.value = 0.7;

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, t);
      envGain.gain.linearRampToValueAtTime(0.42, t + 0.015);
      envGain.gain.setValueAtTime(0.37, t + c.dur * 0.68);
      envGain.gain.exponentialRampToValueAtTime(0.0001, t + c.dur);

      osc1.connect(shaper);
      osc2.connect(osc2Gain);
      osc2Gain.connect(shaper);
      shaper.connect(amGain);

      amGain.connect(f1);
      amGain.connect(f2);
      amGain.connect(f3);
      f1.connect(f1Gain);
      f2.connect(f2Gain);
      f3.connect(f3Gain);
      f1Gain.connect(hp);
      f2Gain.connect(hp);
      f3Gain.connect(hp);
      hp.connect(envGain);
      envGain.connect(out);

      osc1.start(t);
      osc2.start(t);
      rattle.start(t);
      osc1.stop(t + c.dur + 0.03);
      osc2.stop(t + c.dur + 0.03);
      rattle.stop(t + c.dur + 0.03);

      // Tight nasal rasp texture fused to the formant band
      this.createNoiseBurst(
        ctx,
        out,
        t,
        c.dur * 0.92,
        'bandpass',
        c.f1 * 1.04 * pitchScale,
        c.f1 * 0.88 * pitchScale,
        2.8,
        0.09,
        whiteBuf,
      );

      // Crisp short "k-" beak onset transient
      this.createNoiseBurst(
        ctx,
        out,
        t,
        0.024,
        'bandpass',
        2100 * pitchScale,
        1800 * pitchScale,
        2.2,
        0.11,
        whiteBuf,
      );
    }
  }

  private playCrowDizzy(ctx: AudioContext, out: AudioNode, now: number): void {
    // Subtle warm wobbling vertigo flutter (~0.65s, low gain 0.13, no harsh static or hum)
    const dur = 0.65;

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(5.2, now);
    lfo.frequency.linearRampToValueAtTime(6.8, now + dur);

    // Warm main swooping sine tone
    const mainOsc = ctx.createOscillator();
    mainOsc.type = 'sine';
    mainOsc.frequency.setValueAtTime(360, now);
    mainOsc.frequency.exponentialRampToValueAtTime(260, now + 0.22);
    mainOsc.frequency.exponentialRampToValueAtTime(308, now + 0.42);
    mainOsc.frequency.exponentialRampToValueAtTime(235, now + dur);

    const vibGain = ctx.createGain();
    vibGain.gain.value = 18;
    lfo.connect(vibGain);
    vibGain.connect(mainOsc.frequency);

    // Delicate fifth shimmer for swirling dizziness
    const shimmerOsc = ctx.createOscillator();
    shimmerOsc.type = 'sine';
    shimmerOsc.frequency.setValueAtTime(540, now);
    shimmerOsc.frequency.exponentialRampToValueAtTime(395, now + 0.24);
    shimmerOsc.frequency.exponentialRampToValueAtTime(455, now + 0.44);
    shimmerOsc.frequency.exponentialRampToValueAtTime(348, now + dur);

    const shimmerVib = ctx.createGain();
    shimmerVib.gain.value = 26;
    lfo.connect(shimmerVib);
    shimmerVib.connect(shimmerOsc.frequency);

    const shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 0.28;

    // Gentle lowpass keeps tone velvety and warm
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 920;
    lp.Q.value = 0.7;

    // Subtle flutter AM on dedicated upstream node
    const flutterGain = ctx.createGain();
    flutterGain.gain.value = 0.82;
    const flutterDepth = ctx.createGain();
    flutterDepth.gain.value = 0.18;
    lfo.connect(flutterDepth);
    flutterDepth.connect(flutterGain.gain);

    // Soft swell peaking at 0.13 and fading cleanly out
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.13, now + 0.11);
    env.gain.setValueAtTime(0.105, now + 0.34);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    mainOsc.connect(flutterGain);
    shimmerOsc.connect(shimmerGain);
    shimmerGain.connect(flutterGain);
    flutterGain.connect(lp);
    lp.connect(env);
    env.connect(out);

    mainOsc.start(now);
    shimmerOsc.start(now);
    lfo.start(now);
    mainOsc.stop(now + dur + 0.03);
    shimmerOsc.stop(now + dur + 0.03);
    lfo.stop(now + dur + 0.03);
  }

  private playHurt(ctx: AudioContext, out: AudioNode, now: number): void {
    // Low thump
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(160, now);
    thump.frequency.exponentialRampToValueAtTime(42, now + 0.18);
    thumpGain.gain.setValueAtTime(0.34, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    thump.connect(thumpGain);
    thumpGain.connect(out);
    thump.start(now);
    thump.stop(now + 0.22);

    // Startled yelp
    const yelp = ctx.createOscillator();
    const yelpGain = ctx.createGain();
    yelp.type = 'sawtooth';
    yelp.frequency.setValueAtTime(520, now + 0.02);
    yelp.frequency.exponentialRampToValueAtTime(240, now + 0.22);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1100;
    filter.Q.value = 2.5;
    yelpGain.gain.setValueAtTime(0.0001, now + 0.02);
    yelpGain.gain.linearRampToValueAtTime(0.16, now + 0.04);
    yelpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    yelp.connect(filter);
    filter.connect(yelpGain);
    yelpGain.connect(out);
    yelp.start(now + 0.02);
    yelp.stop(now + 0.26);
  }

  private playGameOver(ctx: AudioContext, out: AudioNode, now: number): void {
    // Descending solemn minor cadence
    const notes = [392.0, 349.23, 311.13, 261.63];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.22;
      const dur = idx === notes.length - 1 ? 0.95 : 0.34;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.18, t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + dur + 0.04);
    });
  }

  private playMineralRush(ctx: AudioContext, out: AudioNode, now: number): void {
    // Crystalline upward chord shimmer
    const notes = [523.25, 659.25, 783.99, 987.77, 1318.5, 1567.98];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.1, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.65);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.68);
    });
  }

  public dispose(): void {
    this.disposed = true;
    try {
      this.windSource?.stop();
      this.gustLfo?.stop();
    } catch {
      // Ignore already stopped nodes
    }
    this.windSource?.disconnect();
    this.windFilter?.disconnect();
    this.windGain?.disconnect();
    this.gustLfo?.disconnect();
    this.gustLfoGain?.disconnect();
    this.masterGain?.disconnect();
    this.sampleBuffers.clear();
    this.sampleLoadPromise = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.ambientReady = false;
  }
}
