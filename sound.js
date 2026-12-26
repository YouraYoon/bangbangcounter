/**
 * Web Sound & Korean TTS Engine for 방방이 카운터
 * - Default Alarm: User-provided melody (./assets/alarm.mp3, ~10.5s) with live volume control
 * - Additional synthesized alarm presets (chime / bell / whistle) with DynamicsCompressor loudness boost
 * - Web Speech API optimized for Korean voices across Chrome, Safari, Edge, iOS, Android
 */
class SoundEngine {
  constructor() {
    this.audioCtx = null;
    this.masterGain = null;
    this.compressor = null;
    this.activeNodes = new Set();
    this.alarmAudio = null;
    this.alarmResolve = null;

    this.volume = 1.0;
    this.rate = 1.0;
    this.voice = '';
    this.soundStyle = 'custom_mp3'; // 'custom_mp3' | 'chime' | 'bell' | 'whistle'
    this.voicesLoaded = false;
    this.cachedVoices = [];
    this.onVoicesChangeCallback = null;

    this._initVoiceListener();
    this._initAlarmAudio();
  }

  _initAlarmAudio() {
    if (typeof Audio === 'undefined') return;
    try {
      this.alarmAudio = new Audio('./assets/alarm.mp3');
      this.alarmAudio.preload = 'auto';
      this.alarmAudio.volume = this.volume;
    } catch (_) {
      this.alarmAudio = null;
    }
  }

  _initVoiceListener() {
    if (typeof window.speechSynthesis === 'undefined') return;
    const refresh = () => {
      const all = window.speechSynthesis.getVoices() || [];
      if (all.length > 0) {
        this.cachedVoices = all;
        this.voicesLoaded = true;
        if (typeof this.onVoicesChangeCallback === 'function') {
          this.onVoicesChangeCallback(this.getKoreanVoices());
        }
      }
    };
    refresh();
    if ('onvoiceschanged' in window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = refresh;
    }
  }

  onVoicesChanged(cb) {
    this.onVoicesChangeCallback = cb;
  }

  ensureContext() {
    if (!this.audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.audioCtx = new AudioCtx();

        this.compressor = this.audioCtx.createDynamicsCompressor();
        this.compressor.threshold.setValueAtTime(-14, this.audioCtx.currentTime);
        this.compressor.knee.setValueAtTime(12, this.audioCtx.currentTime);
        this.compressor.ratio.setValueAtTime(8, this.audioCtx.currentTime);
        this.compressor.attack.setValueAtTime(0.003, this.audioCtx.currentTime);
        this.compressor.release.setValueAtTime(0.15, this.audioCtx.currentTime);

        this.masterGain = this.audioCtx.createGain();
        this.masterGain.gain.setValueAtTime(this.volume, this.audioCtx.currentTime);

        this.compressor.connect(this.masterGain);
        this.masterGain.connect(this.audioCtx.destination);
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  unlockAudio() {
    this.ensureContext();
  }

  configure({ volume, rate, voice, soundStyle }) {
    if (typeof volume === 'number') {
      this.volume = Math.max(0, Math.min(1, volume));
      if (this.masterGain && this.audioCtx) {
        this.masterGain.gain.setTargetAtTime(this.volume, this.audioCtx.currentTime, 0.015);
      }
      if (this.alarmAudio) {
        this.alarmAudio.volume = this.volume;
      }
    }
    if (typeof rate === 'number') this.rate = Math.max(0.6, Math.min(1.5, rate));
    if (typeof voice === 'string') this.voice = voice;
    if (typeof soundStyle === 'string') this.soundStyle = soundStyle;
  }

  stopAlarmAudio() {
    if (this.alarmAudio) {
      try {
        this.alarmAudio.pause();
        this.alarmAudio.currentTime = 0;
      } catch (_) {}
    }
    if (this.alarmResolve) {
      const resolve = this.alarmResolve;
      this.alarmResolve = null;
      resolve();
    }
  }

  stopAllSounds() {
    this.stopAlarmAudio();
    for (const node of this.activeNodes) {
      try { node.stop(); } catch (_) {}
      try { node.disconnect(); } catch (_) {}
    }
    this.activeNodes.clear();
  }

  stopSpeech() {
    if (typeof window.speechSynthesis !== 'undefined') {
      try {
        window.speechSynthesis.cancel();
      } catch (_) {}
    }
  }

  stopAll() {
    this.stopAllSounds();
    this.stopSpeech();
  }

  playTone(freq, startOffset, duration, {
    type = 'triangle',
    gainPeak = 0.72,
    attack = 0.01,
    harmonic = true,
    punch = false,
    slideTo = null,
    vibratoHz = 0,
    vibratoDepth = 0
  } = {}) {
    const ctx = this.ensureContext();
    if (!ctx || !this.compressor) return;
    if (this.volume <= 0.001) return;

    const now = ctx.currentTime + startOffset;
    const noteGain = ctx.createGain();
    const safePeak = Math.max(0.001, gainPeak);

    noteGain.gain.setValueAtTime(0.0001, now);
    noteGain.gain.linearRampToValueAtTime(safePeak, now + attack);
    noteGain.gain.setValueAtTime(safePeak * 0.88, now + Math.min(duration * 0.45, attack + 0.08));
    noteGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    noteGain.connect(this.compressor);

    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration * 0.85);
    }

    if (vibratoHz > 0 && vibratoDepth > 0) {
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.setValueAtTime(vibratoHz, now);
      lfoGain.gain.setValueAtTime(vibratoDepth, now);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      this.activeNodes.add(lfo);
      lfo.onended = () => {
        this.activeNodes.delete(lfo);
        try { lfoGain.disconnect(); } catch (_) {}
      };
      lfo.start(now);
      lfo.stop(now + duration + 0.04);
    }

    osc.connect(noteGain);
    this.activeNodes.add(osc);
    osc.onended = () => {
      this.activeNodes.delete(osc);
      try { noteGain.disconnect(); } catch (_) {}
    };
    osc.start(now);
    osc.stop(now + duration + 0.04);

    if (harmonic) {
      const overtone = ctx.createOscillator();
      const overGain = ctx.createGain();
      overtone.type = punch ? 'sawtooth' : 'triangle';
      overtone.frequency.setValueAtTime(freq * 2, now);
      overGain.gain.setValueAtTime(0.0001, now);
      overGain.gain.linearRampToValueAtTime(safePeak * (punch ? 0.42 : 0.36), now + attack);
      overGain.gain.exponentialRampToValueAtTime(0.0001, now + duration * 0.82);
      overtone.connect(overGain);
      overGain.connect(this.compressor);

      this.activeNodes.add(overtone);
      overtone.onended = () => {
        this.activeNodes.delete(overtone);
        try { overGain.disconnect(); } catch (_) {}
      };
      overtone.start(now);
      overtone.stop(now + duration + 0.04);
    }

    if (punch) {
      const bellEdge = ctx.createOscillator();
      const edgeGain = ctx.createGain();
      bellEdge.type = 'square';
      bellEdge.frequency.setValueAtTime(freq * 3, now);
      edgeGain.gain.setValueAtTime(0.0001, now);
      edgeGain.gain.linearRampToValueAtTime(safePeak * 0.16, now + 0.006);
      edgeGain.gain.exponentialRampToValueAtTime(0.0001, now + Math.min(0.22, duration * 0.55));
      bellEdge.connect(edgeGain);
      edgeGain.connect(this.compressor);

      this.activeNodes.add(bellEdge);
      bellEdge.onended = () => {
        this.activeNodes.delete(bellEdge);
        try { edgeGain.disconnect(); } catch (_) {}
      };
      bellEdge.start(now);
      bellEdge.stop(now + Math.min(0.25, duration) + 0.03);
    }
  }

  wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async playCustomAlarmMp3() {
    this.stopAlarmAudio();
    if (!this.alarmAudio) {
      this._initAlarmAudio();
    }
    if (!this.alarmAudio) {
      return this.playSynthChimeAlarm();
    }

    return new Promise((resolve) => {
      const audio = this.alarmAudio;
      let settled = false;
      let fallbackTimer = null;

      const finish = () => {
        if (settled) return;
        settled = true;
        if (fallbackTimer) clearTimeout(fallbackTimer);
        audio.removeEventListener('ended', onEnded);
        audio.removeEventListener('error', onError);
        if (this.alarmResolve === finish) {
          this.alarmResolve = null;
        }
        resolve();
      };

      const onEnded = () => finish();
      const onError = () => {
        finish();
      };

      this.alarmResolve = finish;
      audio.addEventListener('ended', onEnded);
      audio.addEventListener('error', onError);

      try {
        audio.currentTime = 0;
        audio.volume = this.volume;
        const playPromise = audio.play();
        // Safety cap in case browser blocks/stalls playback
        fallbackTimer = setTimeout(finish, 15000);
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            // Fallback to synthesized chime if media playback is blocked
            finish();
          });
        }
      } catch (_) {
        finish();
      }
    });
  }

  async playSynthChimeAlarm() {
    this.ensureContext();
    this.playTone(1396.9, 0.0, 0.16, { type: 'square', gainPeak: 0.48, harmonic: false });
    this.playTone(1760.0, 0.18, 0.16, { type: 'square', gainPeak: 0.52, harmonic: false });
    this.playTone(1396.9, 0.38, 0.16, { type: 'square', gainPeak: 0.48, harmonic: false });
    this.playTone(1760.0, 0.56, 0.22, { type: 'square', gainPeak: 0.56, harmonic: false });
    this.playTone(783.99, 0.88, 0.32, { type: 'triangle', gainPeak: 0.92, punch: true });
    this.playTone(659.25, 1.18, 0.32, { type: 'triangle', gainPeak: 0.92, punch: true });
    this.playTone(523.25, 1.48, 0.78, { type: 'triangle', gainPeak: 1.0, punch: true });
    this.playTone(1046.5, 1.48, 0.68, { type: 'triangle', gainPeak: 0.48, harmonic: false });
    this.playTone(392.0, 1.48, 0.72, { type: 'sawtooth', gainPeak: 0.28, harmonic: false });
    await this.wait(2300);
  }

  async playAlarmSound() {
    if (this.soundStyle === 'custom_mp3') {
      await this.playCustomAlarmMp3();
      return;
    }

    this.ensureContext();
    if (this.soundStyle === 'whistle') {
      this.playTone(2750, 0.0, 0.78, { type: 'sine', gainPeak: 0.95, harmonic: true, vibratoHz: 38, vibratoDepth: 115, slideTo: 2350 });
      this.playTone(2500, 0.90, 0.22, { type: 'square', gainPeak: 0.55, harmonic: false });
      this.playTone(2500, 1.18, 0.22, { type: 'square', gainPeak: 0.55, harmonic: false });
      this.playTone(2500, 1.46, 0.42, { type: 'square', gainPeak: 0.62, harmonic: false });
      await this.wait(1950);
      return;
    }

    if (this.soundStyle === 'bell') {
      this.playTone(1046.5, 0.0, 0.36, { type: 'triangle', gainPeak: 0.92, punch: true });
      this.playTone(880.0, 0.32, 0.36, { type: 'triangle', gainPeak: 0.92, punch: true });
      this.playTone(783.99, 0.64, 0.36, { type: 'triangle', gainPeak: 0.92, punch: true });
      this.playTone(659.25, 0.96, 0.45, { type: 'triangle', gainPeak: 0.95, punch: true });
      this.playTone(1318.5, 1.46, 0.26, { type: 'square', gainPeak: 0.48, harmonic: true });
      this.playTone(1318.5, 1.76, 0.52, { type: 'square', gainPeak: 0.54, harmonic: true });
      await this.wait(2320);
      return;
    }

    await this.playSynthChimeAlarm();
  }

  playCountdownTick(secondsLeft) {
    this.ensureContext();
    const freq = secondsLeft === 1 ? 1174.66 : 880;
    this.playTone(freq, 0, 0.16, { type: 'triangle', gainPeak: 0.58, harmonic: true });
  }

  playClickSound() {
    this.ensureContext();
    this.playTone(740, 0, 0.07, { type: 'sine', gainPeak: 0.22, harmonic: false });
  }

  getKoreanVoices() {
    if (typeof window.speechSynthesis === 'undefined') return [];
    const voices = window.speechSynthesis.getVoices() || this.cachedVoices || [];
    const koVoices = voices.filter((v) => v.lang && v.lang.toLowerCase().replace('_', '-').startsWith('ko'));

    const priority = ['yuna', 'sora', 'sunhi', 'heami', 'google', 'injoon', 'jiyun'];
    const score = (v) => {
      const n = (v.name || '').toLowerCase();
      const idx = priority.findIndex((p) => n.includes(p));
      return idx === -1 ? 99 : idx;
    };

    return koVoices.sort((a, b) => score(a) - score(b));
  }

  isSpeechSupported() {
    return typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined';
  }

  async speak(text) {
    const cleanText = String(text || '').trim();
    if (!cleanText) return;

    if (!this.isSpeechSupported()) {
      await this.wait(1200);
      return;
    }

    try {
      window.speechSynthesis.cancel();
    } catch (_) {}
    await this.wait(60);

    await new Promise((resolve) => {
      try {
        const utter = new SpeechSynthesisUtterance(cleanText);
        utter.lang = 'ko-KR';
        utter.rate = this.rate;
        utter.volume = this.volume;

        const koVoices = this.getKoreanVoices();
        const selected = this.voice
          ? koVoices.find((v) => v.name === this.voice)
          : koVoices[0];
        if (selected) {
          utter.voice = selected;
          utter.lang = selected.lang || 'ko-KR';
        }

        let settled = false;
        let safetyTimer = null;
        let resumeTimer = null;

        const finish = () => {
          if (settled) return;
          settled = true;
          if (safetyTimer) clearTimeout(safetyTimer);
          if (resumeTimer) clearInterval(resumeTimer);
          resolve();
        };

        utter.onend = finish;
        utter.onerror = finish;

        resumeTimer = setInterval(() => {
          if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
            window.speechSynthesis.pause();
            window.speechSynthesis.resume();
          }
        }, 10000);

        const estMs = Math.max(4500, Math.round((cleanText.length * 290) / Math.max(0.6, this.rate)) + 3000);
        safetyTimer = setTimeout(finish, estMs);

        window.speechSynthesis.speak(utter);
      } catch (_) {
        resolve();
      }
    });
  }
}

window.soundEngine = new SoundEngine();
