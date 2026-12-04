const CHORDS = [
  [45, 57, 64, 72, 71, 69], [41, 53, 60, 69, 67, 64],
  [48, 55, 64, 67, 74, 72], [43, 55, 62, 71, 69, 67],
  [45, 57, 64, 76, 72, 69], [41, 53, 60, 72, 69, 65],
  [50, 57, 65, 69, 72, 74], [43, 55, 62, 71, 67, 64]
];
const ACTIONS = {
  draw: { hz: 2500, width: 840, gain: .16, hold: 52 },
  sweep: { hz: 870, width: 650, gain: .26, hold: 152 },
  roll: { hz: 520, width: 540, gain: .15, hold: 134 },
  spark: { hz: 3600, width: 1100, gain: .16, hold: 174 }
};
const ONSETS = [.49, 1.94, 3.24, 4.53, 5.82, 7.20, 8.71];

export class SnowSound {
  effects = true;
  music = true;
  beat = 0;
  voices = new Map();
  nextPress = 0;
  drawing = new Map();

  enable() {
    if (!this.context) {
      const Audio = window.AudioContext ?? window.webkitAudioContext;
      if (!Audio) return;
      try { this.setup(new Audio()); } catch { return; }
    }
    const resume = this.context.state === 'running' ? Promise.resolve() : this.context.resume();
    resume.then(() => this.startMusic(), () => {});
  }

  setup(ctx) {
    this.context = ctx;
    this.master = ctx.createDynamicsCompressor();
    this.master.threshold.value = -20;
    this.master.ratio.value = 3;
    this.master.connect(ctx.destination);
    if (ctx.createMediaStreamDestination) {
      this.capture = ctx.createMediaStreamDestination();
      this.master.connect(this.capture);
    }
    this.fx = ctx.createGain();
    this.fx.gain.value = this.effects ? .87 : 0;
    this.fx.connect(this.master);
    this.bed = ctx.createGain();
    this.bed.gain.value = this.music ? .35 : 0;
    this.bed.connect(this.master);
    this.noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 4), ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    let low = 0, soft = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      low = low * .89 + white * .11;
      soft = soft * .998 + Math.random() * .002;
      data[i] = (white * .26 + low * .74) * (.39 + soft);
    }
    this.fadeSeam(this.noise);
    this.sparkler = this.crackle();
    fetch(new URL('./audio/snow.mp3', import.meta.url))
      .then(response => response.ok ? response.arrayBuffer() : Promise.reject())
      .then(data => ctx.decodeAudioData(data))
      .then(buffer => {
        this.snow = buffer;
        this.brush = this.brushTexture(buffer);
        for (const kind of ['draw', 'sweep', 'roll']) this.stopVoice(kind);
      }, () => {});
  }

  crackle() {
    const rate = this.context.sampleRate;
    const buffer = this.context.createBuffer(1, Math.round(rate * 4.8), rate);
    const output = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < output.length; i++) {
      const noise = Math.random() * 2 - 1;
      output[i] = (noise - last * .76) * (.011 + .011 * Math.sin(i / rate * 13));
      last = noise;
    }
    for (let i = 0; i < 720; i++) {
      const start = Math.floor(Math.random() * output.length);
      const decay = .0018 + Math.random() * .009;
      const peak = .026 + Math.random() ** 2.5 * .39;
      const length = Math.round(decay * rate * 4.7);
      for (let j = 0; j < length; j++) {
        const envelope = Math.exp(-j / (decay * rate)) * Math.min(1, j / (rate * .00030));
        output[(start + j) % output.length] += (Math.random() * 2 - 1) * envelope * peak;
      }
    }
    return buffer;
  }

  brushTexture(recording) {
    const rate = recording.sampleRate, samples = recording.getChannelData(0);
    const loop = this.context.createBuffer(1, Math.round(rate * 3.7), rate);
    const output = loop.getChannelData(0);
    for (let start = 0; start < output.length; start += Math.round(rate * .047)) {
      const length = Math.round(rate * (.108 + Math.random() * .042));
      const offset = Math.round(rate * (ONSETS[Math.floor(Math.random() * ONSETS.length)] + Math.random() * .16));
      for (let i = 0; i < length; i++) {
        const at = (i + start) % output.length;
        const envelope = Math.sin(Math.PI * i / length) ** 2;
        output[at] += (samples[offset + i] ?? 0) * envelope * .76;
      }
    }
    return loop;
  }

  fadeSeam(buffer) {
    const count = Math.min(Math.round(buffer.sampleRate * .035), buffer.length >> 3);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < count; i++) {
        const envelope = Math.sin(i / count * Math.PI * .5);
        data[i] *= envelope;
        data[data.length - i - 1] *= envelope;
      }
    }
  }

  setEffects(value) {
    this.effects = value;
    if (value) this.enable();
    if (this.fx) this.fx.gain.setTargetAtTime(value ? .87 : 0, this.context.currentTime, .09);
  }

  setMusic(value) {
    this.music = value;
    if (value) this.enable();
    else {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.bed) this.bed.gain.setTargetAtTime(value ? .35 : 0, this.context.currentTime, .12);
  }

  startMusic() {
    if (!this.music || this.timer) return;
    this.chord();
    this.timer = setInterval(() => this.chord(), 3440);
  }

  chord() {
    if (!this.music || document.hidden || this.context.state !== 'running') return;
    const notes = CHORDS[this.beat++ % CHORDS.length];
    for (const [index, midi] of notes.entries()) {
      const ctx = this.context;
      const start = ctx.currentTime + [0, .24, .57, 1.13, 1.88, 2.66][index];
      const sustain = index < 2 ? 3.55 : 2.23;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(.0001, start);
      gain.gain.exponentialRampToValueAtTime(index < 2 ? .14 : .19, start + .026);
      gain.gain.exponentialRampToValueAtTime(index < 2 ? .043 : .032, start + .32);
      gain.gain.exponentialRampToValueAtTime(.0001, start + sustain);
      for (const [ratio, amplitude] of [[1, 1], [2, .14], [3.003, .036]]) {
        const oscillator = ctx.createOscillator();
        const partial = ctx.createGain();
        oscillator.frequency.value = 440 * 2 ** ((midi - 69) / 12) * ratio;
        partial.gain.value = amplitude;
        oscillator.connect(partial).connect(gain);
        oscillator.start(start);
        oscillator.stop(start + sustain + .03);
      }
      gain.connect(this.bed);
    }
  }

  voice(kind) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    source.buffer = kind === 'spark' ? (this.sparkler ?? this.noise) : (this.brush ?? this.noise);
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = .25;
    const high = ctx.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = kind === 'roll' ? 72 : kind === 'sweep' ? 113 : 280;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(high).connect(gain).connect(this.fx);
    source.start(ctx.currentTime, source.buffer.duration * (.12 + Math.random() * .64));
    const voice = { source, filter, gain, release: null, idle: null };
    this.voices.set(kind, voice);
    return voice;
  }

  stopVoice(kind) {
    const voice = this.voices.get(kind);
    if (!voice) return;
    clearTimeout(voice.release);
    clearTimeout(voice.idle);
    this.voices.delete(kind);
    if (kind === 'draw') this.drawing.clear();
    const now = this.context.currentTime;
    voice.gain.gain.setTargetAtTime(0, now, .052);
    voice.source.stop(now + .28);
  }

  play(kind, strength, sourceId = kind) {
    const ctx = this.context;
    if (!this.effects || ctx?.state !== 'running' || document.hidden) return;
    if (kind === 'draw') {
      if (strength <= 0) {
        this.drawing.delete(sourceId);
        const otherMoving = [...this.drawing.values()].some(time => ctx.currentTime - time < .055);
        const voice = this.voices.get(kind);
        if (voice && !otherMoving) voice.gain.gain.setTargetAtTime(0, ctx.currentTime, .012);
        return;
      }
      this.drawing.set(sourceId, ctx.currentTime);
    }
    if (kind === 'press') {
      if (strength > .55) this.press(strength);
      return;
    }

    const config = ACTIONS[kind];
    if (!config) return;
    const voice = this.voices.get(kind) ?? this.voice(kind);
    const now = ctx.currentTime;
    const level = config.gain * (.15 + strength * .85) * (kind !== 'spark' && this.brush ? 1.48 : 1);
    voice.gain.gain.setTargetAtTime(level, now, kind === 'draw' ? .024 : kind === 'sweep' ? .085 : .059);
    voice.filter.frequency.setTargetAtTime(config.hz + config.width * strength, now, .089);
    clearTimeout(voice.release);
    clearTimeout(voice.idle);
    voice.release = setTimeout(() => {
      voice.gain.gain.setTargetAtTime(0, ctx.currentTime, kind === 'draw' ? .016 : kind === 'spark' ? .085 : .126);
    }, config.hold);
    voice.idle = setTimeout(() => this.stopVoice(kind), config.hold + 1500);
  }

  press(strength) {
    const ctx = this.context, now = ctx.currentTime;
    if (!this.snow || now < this.nextPress) return;
    this.nextPress = now + .26;
    const source = ctx.createBufferSource();
    source.buffer = this.snow;
    source.playbackRate.value = .88 + strength * .12;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1420;
    const gain = ctx.createGain(), duration = .26;
    gain.gain.setValueAtTime(.0001, now);
    gain.gain.linearRampToValueAtTime(strength * .28, now + .059);
    gain.gain.exponentialRampToValueAtTime(.0001, now + duration);
    source.connect(filter).connect(gain).connect(this.fx);
    source.start(now, ONSETS[Math.floor(Math.random() * ONSETS.length)]);
    source.stop(now + duration);
  }
}
