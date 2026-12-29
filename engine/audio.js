/**
 * 16-bit JRPG Web Audio API Synthesizer (SNES / Chrono Trigger vibe)
 * ไม่ใช้ไฟล์ .mp3 ภายนอก — สร้างเสียงทั้งหมดจาก oscillator + arpeggio + bassline
 */

const MUTE_KEY = "sott_audio_muted";

const TRACKS = {
  title: {
    bpm: 84,
    leadWave: "triangle",
    bassWave: "sine",
    lead: [261.63, 329.63, 392.0, 493.88, 392.0, 329.63, 293.66, 392.0],
    bass: [130.81, 130.81, 146.83, 146.83, 164.81, 164.81, 146.83, 196.0],
    leadGain: 0.08,
    bassGain: 0.07
  },
  explore_day: {
    bpm: 112,
    leadWave: "triangle",
    bassWave: "triangle",
    lead: [329.63, 392.0, 440.0, 392.0, 329.63, 293.66, 261.63, 293.66],
    bass: [130.81, 164.81, 196.0, 164.81, 146.83, 174.61, 196.0, 146.83],
    leadGain: 0.065,
    bassGain: 0.06
  },
  explore_night: {
    bpm: 92,
    leadWave: "sine",
    bassWave: "triangle",
    lead: [220.0, 261.63, 329.63, 261.63, 246.94, 196.0, 220.0, 0],
    bass: [110.0, 110.0, 98.0, 98.0, 87.31, 87.31, 82.41, 110.0],
    leadGain: 0.06,
    bassGain: 0.065
  },
  battle: {
    bpm: 148,
    leadWave: "square",
    bassWave: "sawtooth",
    lead: [293.66, 349.23, 440.0, 392.0, 349.23, 440.0, 523.25, 440.0],
    bass: [146.83, 146.83, 174.61, 174.61, 196.0, 196.0, 164.81, 146.83],
    leadGain: 0.04,
    bassGain: 0.035
  },
  boss: {
    bpm: 164,
    leadWave: "sawtooth",
    bassWave: "square",
    lead: [220.0, 233.08, 293.66, 220.0, 261.63, 233.08, 220.0, 196.0],
    bass: [110.0, 110.0, 116.54, 110.0, 130.81, 116.54, 110.0, 98.0],
    leadGain: 0.038,
    bassGain: 0.038
  }
};

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.muted = this._loadMute();
    this.currentTrack = null;
    this.stepIdx = 0;
    this.timer = null;
  }

  _loadMute() {
    try {
      return localStorage.getItem(MUTE_KEY) === "1";
    } catch {
      return false;
    }
  }

  _saveMute() {
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }

  isMuted() {
    return this.muted;
  }

  unlock() {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    if (this.currentTrack && !this.timer && !this.muted) {
      this._startLoop(this.currentTrack);
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    this._saveMute();
    if (this.muted) {
      this._clearLoop();
    } else {
      this.unlock();
      if (this.currentTrack) this._startLoop(this.currentTrack);
    }
    return this.muted;
  }

  _tone(freq, { type = "square", duration = 0.12, gain = 0.08, endFreq = null, delay = 0 } = {}) {
    if (this.muted || !this.ctx || !freq) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq && endFreq > 0) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
    }
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(amp);
    amp.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playSfx(name) {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx) return;

    switch (name) {
      case "menu_move":
        this._tone(660, { type: "triangle", duration: 0.045, gain: 0.06 });
        break;
      case "menu_confirm":
        this._tone(523.25, { type: "triangle", duration: 0.06, gain: 0.07 });
        this._tone(783.99, { type: "triangle", duration: 0.09, gain: 0.07, delay: 0.05 });
        break;
      case "menu_cancel":
        this._tone(330, { type: "triangle", duration: 0.08, gain: 0.06, endFreq: 220 });
        break;
      case "attack_slash":
        this._tone(420, { type: "sawtooth", duration: 0.09, gain: 0.09, endFreq: 95 });
        this._tone(160, { type: "square", duration: 0.07, gain: 0.06, endFreq: 70, delay: 0.03 });
        break;
      case "weakness_hit":
        this._tone(659.25, { type: "square", duration: 0.08, gain: 0.075 });
        this._tone(987.77, { type: "square", duration: 0.14, gain: 0.08, delay: 0.05 });
        break;
      case "magic_cast":
        this._tone(523.25, { type: "sine", duration: 0.12, gain: 0.07, endFreq: 880 });
        this._tone(659.25, { type: "triangle", duration: 0.16, gain: 0.07, endFreq: 1046.5, delay: 0.06 });
        break;
      case "heal":
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
          this._tone(f, { type: "triangle", duration: 0.16, gain: 0.07, delay: i * 0.055 });
        });
        break;
      case "rage_ready":
        this._tone(440, { type: "sawtooth", duration: 0.09, gain: 0.065 });
        this._tone(587.33, { type: "sawtooth", duration: 0.09, gain: 0.07, delay: 0.08 });
        this._tone(880, { type: "square", duration: 0.2, gain: 0.075, delay: 0.16 });
        break;
      case "limit_break":
        [220, 329.63, 440, 659.25, 880].forEach((f, i) => {
          this._tone(f, { type: "sawtooth", duration: 0.22, gain: 0.08, delay: i * 0.05 });
        });
        this._tone(110, { type: "square", duration: 0.4, gain: 0.09, endFreq: 55, delay: 0.12 });
        break;
      case "dragon_wing":
        this._tone(180, { type: "sawtooth", duration: 0.24, gain: 0.085, endFreq: 420 });
        this._tone(360, { type: "triangle", duration: 0.26, gain: 0.075, endFreq: 190, delay: 0.06 });
        break;
      case "victory":
        [523.25, 523.25, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
          const d = [0, 0.1, 0.2, 0.3, 0.44, 0.6][i];
          this._tone(f, { type: "square", duration: i === 5 ? 0.38 : 0.11, gain: 0.065, delay: d });
        });
        break;
      case "save":
        this._tone(587.33, { type: "triangle", duration: 0.1, gain: 0.07 });
        this._tone(880, { type: "triangle", duration: 0.18, gain: 0.075, delay: 0.09 });
        break;
      default:
        break;
    }
  }

  _clearLoop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  _startLoop(trackKey) {
    this._clearLoop();
    const t = TRACKS[trackKey] || TRACKS.title;
    const stepMs = Math.round((60 / t.bpm) * 500);
    this.stepIdx = 0;

    this.timer = setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== "running") return;
      const i = this.stepIdx % t.lead.length;
      const leadNote = t.lead[i];
      const bassNote = t.bass[i];
      const dur = (stepMs / 1000) * 0.85;
      if (leadNote) this._tone(leadNote, { type: t.leadWave, duration: dur, gain: t.leadGain });
      if (bassNote) this._tone(bassNote, { type: t.bassWave, duration: dur, gain: t.bassGain });
      this.stepIdx += 1;
    }, stepMs);
  }

  playBgm(trackName, { isNight = false } = {}) {
    let key = trackName;
    if (trackName === "explore") key = isNight ? "explore_night" : "explore_day";
    if (!TRACKS[key]) key = "title";
    if (this.currentTrack === key && this.timer) return;
    this.currentTrack = key;
    if (!this.muted && this.ctx && this.ctx.state === "running") {
      this._startLoop(key);
    }
  }

  stopBgm() {
    this.currentTrack = null;
    this._clearLoop();
  }
}

export const audio = new AudioEngine();
