class TrainSoundFX {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  playTone(freqStart, freqEnd, duration, type = 'sine', volume = 0.18, delay = 0) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  playNoise(duration, volume = 0.18, filterFreq = 900, filterType = 'lowpass', delay = 0) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const bufferSize = Math.floor(this.ctx.sampleRate * duration);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start(now);
  }

  // ボタンタップ・UI選択音
  click() {
    this.playTone(660, 880, 0.07, 'sine', 0.14);
  }

  // サイコロ確定音
  diceRoll() {
    this.playNoise(0.08, 0.16, 1600, 'bandpass', 0);
    this.playNoise(0.08, 0.16, 2000, 'bandpass', 0.07);
    this.playTone(523.25, 783.99, 0.14, 'triangle', 0.2, 0.12);
  }

  // 電車1マス移動音（ガタンゴトン）
  trainStep() {
    this.playNoise(0.055, 0.14, 520, 'lowpass', 0);
    this.playNoise(0.055, 0.12, 460, 'lowpass', 0.075);
  }

  // 駅到着チャイム
  arriveStation() {
    this.playTone(659.25, 659.25, 0.16, 'sine', 0.16, 0);
    this.playTone(523.25, 523.25, 0.22, 'sine', 0.16, 0.14);
  }

  // 物件購入・コイン音
  coin() {
    this.playTone(987.77, 987.77, 0.08, 'sine', 0.18, 0);
    this.playTone(1318.51, 1318.51, 0.24, 'sine', 0.2, 0.07);
  }

  // 臨時収入・カード入手
  plusEvent() {
    this.playTone(523.25, 523.25, 0.1, 'triangle', 0.18, 0);
    this.playTone(659.25, 659.25, 0.1, 'triangle', 0.18, 0.08);
    this.playTone(783.99, 783.99, 0.1, 'triangle', 0.18, 0.16);
    this.playTone(1046.5, 1046.5, 0.28, 'triangle', 0.2, 0.24);
  }

  // ハプニング出費（マイナス）
  minusEvent() {
    this.playTone(440, 392, 0.14, 'sawtooth', 0.14, 0);
    this.playTone(369.99, 293.66, 0.28, 'sawtooth', 0.15, 0.13);
  }

  // 駅独占・ゴール一番乗りファンファーレ
  fanfare() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
    const times = [0, 0.1, 0.2, 0.3, 0.44, 0.56];
    const durs  = [0.09, 0.09, 0.09, 0.12, 0.1, 0.38];
    notes.forEach((f, i) => {
      this.playTone(f, f, durs[i], 'triangle', 0.2, times[i]);
    });
  }

  // デビル憑依・悪行
  devil() {
    this.playTone(246.94, 130.81, 0.24, 'sawtooth', 0.18, 0);
    this.playTone(233.08, 110.0, 0.32, 'sawtooth', 0.18, 0.18);
    this.playNoise(0.25, 0.14, 600, 'lowpass', 0.1);
  }

  // ワープ・カード使用
  warp() {
    this.playTone(280, 1180, 0.28, 'sine', 0.18, 0);
    this.playTone(420, 1560, 0.26, 'triangle', 0.14, 0.06);
  }

  playByName(name) {
    if (name === 'click') this.click();
    else if (name === 'diceRoll') this.diceRoll();
    else if (name === 'trainStep') this.trainStep();
    else if (name === 'arriveStation') this.arriveStation();
    else if (name === 'coin') this.coin();
    else if (name === 'plusEvent') this.plusEvent();
    else if (name === 'minusEvent') this.minusEvent();
    else if (name === 'fanfare') this.fanfare();
    else if (name === 'devil') this.devil();
    else if (name === 'warp') this.warp();
  }
}

export const sfx = new TrainSoundFX();