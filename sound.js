const EFFECTS = {
  press: { period: .11, length: .23, rate: .78, cutoff: 1300, vol: .43, noise: .10 },
  draw: { period: .075, length: .115, rate: 1.13, cutoff: 3400, vol: .28, noise: .10 },
  sweep: { period: .086, length: .21, rate: .88, cutoff: 2350, vol: .34, noise: .15 },
  roll: { period: .13, length: .18, rate: .69, cutoff: 1650, vol: .24, noise: .08 },
  spark: { period: .095, length: .13, rate: 1, cutoff: 4700, vol: 0, noise: .047 }
};
const SNOW_ONSETS = [.49, 1.94, 3.24, 4.53, 5.82, 7.20, 8.71];
const CHORDS = [
  [45, 57, 60, 64, 71], [41, 53, 57, 60, 67],
  [48, 55, 60, 64, 72], [43, 55, 59, 62, 67]
];

export class SnowSound {
  effects = true;
  music = false;
  last = new Map();
  beat = 0;

  enable() {
    if (!this.context) {
      const Audio = window.AudioContext ?? window.webkitAudioContext;
      if (!Audio) return;
      try {
        this.context = new Audio();
      } catch {
        return;
      }
      const ctx = this.context;
      this.master = ctx.createGain();
      this.master.gain.value = .69;
      this.master.connect(ctx.destination);
      if (ctx.createMediaStreamDestination) {
        this.capture = ctx.createMediaStreamDestination();
        this.master.connect(this.capture);
      }
      this.fx = ctx.createGain();
      this.fx.connect(this.master);
      this.bed = ctx.createGain();
      this.bed.gain.value = .12;
      this.bed.connect(this.master);
      this.noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .4), ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      let low = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        low = low * .85 + white * .15;
        data[i] = (white * .24 + low * .76) * (.30 + Math.random() * .70);
      }
      fetch(new URL('./audio/snow.mp3', import.meta.url))
        .then(response => response.ok ? response.arrayBuffer() : Promise.reject())
        .then(buffer => ctx.decodeAudioData(buffer))
        .then(buffer => { this.snow = buffer; }, () => {});
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setEffects(value) {
    this.effects = value;
    if (value) this.enable();
    if (this.fx) this.fx.gain.setTargetAtTime(value ? 1 : 0, this.context.currentTime, .05);
  }

  setMusic(value) {
    this.music = value;
    clearInterval(this.timer);
    if (value) this.enable();
    if (!this.bed) return;
    this.bed.gain.setTargetAtTime(value ? .23 : 0, this.context.currentTime, .08);
    if (value) {
      this.chord();
      this.timer = setInterval(() => this.chord(), 3150);
    }
  }

  chord() {
    if (!this.music || document.hidden || this.context.state !== 'running') return;
    const notes = CHORDS[this.beat++ % CHORDS.length];
    for (const [index, midi] of notes.entries()) {
      const ctx = this.context;
      const start = ctx.currentTime + [0, .29, .96, 1.52, 2.03][index];
      const frequency = 440 * 2 ** ((midi - 69) / 12);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(.0001, start);
      gain.gain.linearRampToValueAtTime(index === 0 ? .12 : .062, start + .07);
      gain.gain.exponentialRampToValueAtTime(.0001, start + 3.1);
      gain.connect(this.bed);
      for (const [multiple, type] of [[1, 'sine'], [2, 'triangle']]) {
        const oscillator = ctx.createOscillator();
        const partial = ctx.createGain();
        oscillator.type = type;
        oscillator.frequency.value = frequency * multiple;
        partial.gain.value = multiple === 1 ? 1 : .12;
        oscillator.connect(partial).connect(gain);
        oscillator.start(start);
        oscillator.stop(start + 3.15);
      }
    }
  }

  play(type, strength) {
    const ctx = this.context;
    if (!this.effects || ctx?.state !== 'running' || document.hidden) return;
    const config = EFFECTS[type], now = ctx.currentTime;
    if (!config || now - (this.last.get(type) ?? -10) < config.period) return;
    this.last.set(type, now);
    if (this.snow && config.vol) {
      const source = ctx.createBufferSource();
      source.buffer = this.snow;
      source.playbackRate.value = config.rate * (.91 + Math.random() * .18);
      const offset = SNOW_ONSETS[Math.floor(Math.random() * SNOW_ONSETS.length)] + Math.random() * .072;
      this.voice(source, config, strength * config.vol, offset);
    }
    const texture = ctx.createBufferSource();
    texture.buffer = this.noise;
    this.voice(texture, config, config.noise * strength, Math.random() * .1);
  }

  voice(source, config, level, offset) {
    const ctx = this.context, time = ctx.currentTime;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = config.cutoff * (.90 + Math.random() * .19);
    filter.Q.value = .55;
    const gain = ctx.createGain();
    const duration = config.length * (.85 + Math.random() * .30);
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.linearRampToValueAtTime(Math.max(.0001, level), time + .023);
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    source.connect(filter).connect(gain).connect(this.fx);
    source.start(time, offset);
    source.stop(time + duration);
  }
}
