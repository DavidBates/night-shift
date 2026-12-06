import { WeaponId } from './playroomConfig';

class PlayroomAudioEngine {
  private ctx: AudioContext | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) this.ctx = new Ctx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playAttack(weapon: WeaponId) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;

    if (weapon === 'pistol') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(920, t);
      osc.frequency.exponentialRampToValueAtTime(160, t + 0.14);
      gain.gain.setValueAtTime(0.16, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.16);
      return;
    }

    if (weapon === 'ninja_star') {
      // Metallic shing + air slice
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(2200, t);
      osc.frequency.exponentialRampToValueAtTime(750, t + 0.12);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.14);
      return;
    }

    // Bat / sledgehammer swing whoosh using filtered noise
    const duration = weapon === 'sledgehammer' ? 0.24 : 0.15;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((i / bufferSize) * Math.PI);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(weapon === 'sledgehammer' ? 240 : 480, t);
    filter.frequency.exponentialRampToValueAtTime(weapon === 'sledgehammer' ? 110 : 220, t + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(weapon === 'sledgehammer' ? 0.28 : 0.2, t);
    gain.gain.exponentialRampToValueAtTime(0.01, t + duration);

    noise.connect(filter).connect(gain).connect(ctx.destination);
    noise.start(t);
  }

  playHit(weapon: WeaponId, stageChanged: boolean, destroyed: boolean) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;

    // Primary impact thud / metallic clang
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = weapon === 'ninja_star' ? 'square' : 'triangle';

    const startFreq =
      weapon === 'ninja_star' ? 680 :
      weapon === 'pistol' ? 420 :
      weapon === 'sledgehammer' ? 130 : 210;

    osc.frequency.setValueAtTime(startFreq, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    gain.gain.setValueAtTime(weapon === 'sledgehammer' || weapon === 'ninja_star' ? 0.28 : 0.2, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.2);

    if (stageChanged || destroyed) {
      // Electrical crackle / stage break chime
      const crack = ctx.createOscillator();
      const crackGain = ctx.createGain();
      crack.type = 'sawtooth';
      crack.frequency.setValueAtTime(destroyed ? 320 : 540, t + 0.03);
      crack.frequency.exponentialRampToValueAtTime(destroyed ? 55 : 180, t + (destroyed ? 0.55 : 0.26));
      crackGain.gain.setValueAtTime(0.18, t + 0.03);
      crackGain.gain.exponentialRampToValueAtTime(0.001, t + (destroyed ? 0.58 : 0.28));
      crack.connect(crackGain).connect(ctx.destination);
      crack.start(t + 0.03);
      crack.stop(t + (destroyed ? 0.6 : 0.3));
    }
  }

  playWeaponSwitch() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(860, t + 0.06);
    gain.gain.setValueAtTime(0.08, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.08);
  }
}

export const playroomAudio = new PlayroomAudioEngine();
