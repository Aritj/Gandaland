import type { Callout } from '@gandaland/engine';
import { soundVolume } from './controls.js';

/** Where the local announcer pack lives (see public/sounds/README.md). */
const ANNOUNCER_DIR = '/sounds/announcer';
const EXTENSIONS = ['wav', 'mp3', 'ogg'];
/** Gap between queued announcer lines. */
const ANNOUNCER_GAP = 0.15;

export type EffectSound =
  | 'cast'
  | 'boom'
  | 'big-boom'
  | 'zap'
  | 'whoosh'
  | 'crumble'
  | 'death'
  | 'hurt'
  | 'denied'
  | 'ready-check';

/**
 * Game audio. Announcer callouts come from the local sound pack (missing files are silently
 * skipped) and play one after another; effects are tiny synthesized sounds, so they need no
 * files. Volumes come from the Controls dialog. Audio starts after the first click or key
 * press (browsers require a user gesture).
 */
export class SoundBoard {
  private ctx: AudioContext | null = null;
  private readonly clips = new Map<string, Promise<AudioBuffer | null>>();
  private announcerFreeAt = 0;
  private readonly unlock = (): void => void this.context()?.resume();

  constructor() {
    window.addEventListener('pointerdown', this.unlock);
    window.addEventListener('keydown', this.unlock);
  }

  destroy(): void {
    window.removeEventListener('pointerdown', this.unlock);
    window.removeEventListener('keydown', this.unlock);
    void this.ctx?.close();
    this.ctx = null;
  }

  /** Start loading the announcer pack so the first callout isn't late. */
  preload(callouts: readonly Callout[]): void {
    for (const c of callouts) void this.clip(c);
  }

  /** Queue announcer lines (each waits for the previous one to finish). */
  announce(callouts: readonly Callout[]): void {
    const volume = soundVolume('announcer');
    if (volume <= 0) return;
    for (const c of callouts) {
      void this.clip(c).then((buffer) => {
        const ctx = this.ctx;
        if (!buffer || !ctx) return;
        const start = Math.max(ctx.currentTime, this.announcerFreeAt);
        this.announcerFreeAt = start + buffer.duration + ANNOUNCER_GAP;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const gain = ctx.createGain();
        gain.gain.value = volume;
        src.connect(gain).connect(ctx.destination);
        src.start(start);
      });
    }
  }

  /**
   * The ready-check chime. Unlike `effect`, it first wakes the audio up if it's asleep (the
   * lobby may not have had a click since this board was made); browsers allow that once the
   * page has had any click or key press.
   */
  async chime(): Promise<void> {
    const ctx = this.context();
    if (ctx && ctx.state !== 'running') await ctx.resume().catch(() => undefined);
    this.effect('ready-check');
  }

  /** A synthesized effect; `loudness` (0..1) lets far-away things be quieter. */
  effect(kind: EffectSound, loudness = 1): void {
    const volume = soundVolume('effects') * loudness;
    const ctx = this.context();
    if (!ctx || volume <= 0.01 || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const out = ctx.createGain();
    out.connect(ctx.destination);
    switch (kind) {
      case 'cast':
        this.noise(ctx, out, t, 0.14, 1800, volume * 0.25);
        break;
      case 'whoosh':
        this.sweep(ctx, out, t, 'sine', 300, 1400, 0.18, volume * 0.25);
        break;
      case 'boom':
        this.sweep(ctx, out, t, 'sine', 140, 40, 0.25, volume * 0.6);
        this.noise(ctx, out, t, 0.18, 900, volume * 0.35);
        break;
      case 'big-boom':
        this.sweep(ctx, out, t, 'sine', 110, 30, 0.5, volume * 0.8);
        this.noise(ctx, out, t, 0.45, 600, volume * 0.5);
        break;
      case 'zap':
        this.sweep(ctx, out, t, 'square', 1600, 200, 0.16, volume * 0.18);
        this.noise(ctx, out, t, 0.12, 4000, volume * 0.2);
        break;
      case 'crumble':
        this.noise(ctx, out, t, 0.35, 400, volume * 0.5);
        this.sweep(ctx, out, t, 'triangle', 90, 50, 0.3, volume * 0.4);
        break;
      case 'death':
        this.sweep(ctx, out, t, 'sawtooth', 420, 70, 0.6, volume * 0.18);
        break;
      case 'hurt':
        this.sweep(ctx, out, t, 'triangle', 260, 120, 0.12, volume * 0.35);
        break;
      case 'denied':
        // Two short, flat buzzes: "not ready".
        this.sweep(ctx, out, t, 'square', 190, 170, 0.07, volume * 0.14);
        this.sweep(ctx, out, t + 0.1, 'square', 190, 170, 0.07, volume * 0.14);
        break;
      case 'ready-check':
        // Three rising notes (C, E, G): "get ready".
        [523, 659, 784].forEach((hz, i) => {
          this.sweep(ctx, out, t + i * 0.13, 'triangle', hz, hz, 0.28, volume * 0.45);
        });
        break;
    }
  }

  private context(): AudioContext | null {
    if (!this.ctx && typeof AudioContext !== 'undefined') this.ctx = new AudioContext();
    return this.ctx;
  }

  private clip(name: string): Promise<AudioBuffer | null> {
    let p = this.clips.get(name);
    if (!p) {
      p = this.load(name);
      this.clips.set(name, p);
    }
    return p;
  }

  private async load(name: string): Promise<AudioBuffer | null> {
    const ctx = this.context();
    if (!ctx) return null;
    for (const ext of EXTENSIONS) {
      try {
        const res = await fetch(`${ANNOUNCER_DIR}/${name}.${ext}`);
        const type = res.headers.get('content-type') ?? '';
        if (!res.ok || type.includes('text/html')) continue; // missing (or the SPA fallback)
        return await ctx.decodeAudioData(await res.arrayBuffer());
      } catch {
        // not this one; try the next format
      }
    }
    return null;
  }

  private sweep(
    ctx: AudioContext,
    out: AudioNode,
    t: number,
    type: OscillatorType,
    from: number,
    to: number,
    seconds: number,
    volume: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + seconds);
  }

  private noise(
    ctx: AudioContext,
    out: AudioNode,
    t: number,
    seconds: number,
    cutoff: number,
    volume: number,
  ): void {
    const length = Math.ceil(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    src.connect(filter).connect(gain).connect(out);
    src.start(t);
  }
}
