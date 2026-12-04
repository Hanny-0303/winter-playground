import { PinchGesture } from './gestures.js?v=7';

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]
];
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const average = (a, b) => ({ x: (a.x + b.x) * .5, y: (a.y + b.y) * .5 });
const map = (p) => ({ x: clamp((.955 - p.x) / .91), y: clamp((p.y - .045) / .91) });

export class HandPreview {
  constructor(video, canvas) {
    this.video = video;
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
  }

  draw(hands) {
    const width = this.video.videoWidth, height = this.video.videoHeight;
    if (!width || !height) return;
    if (width !== this.canvas.width) this.canvas.width = width;
    if (height !== this.canvas.height) this.canvas.height = height;
    const ctx = this.context;
    ctx.clearRect(0, 0, width, height);
    const size = Math.max(2.5, Math.min(width, height) / 108);
    for (let i = 0; i < hands.length; i++) {
      const hand = hands[i];
      const tone = i ? '#fddfa6' : '#a4f5ec';
      ctx.lineJoin = ctx.lineCap = 'round';
      ctx.strokeStyle = '#173d53';
      ctx.shadowColor = '#152e47';
      ctx.shadowBlur = size;
      ctx.beginPath();
      for (const [a, b] of CONNECTIONS) {
        ctx.moveTo((1 - hand[a].x) * width, hand[a].y * height);
        ctx.lineTo((1 - hand[b].x) * width, hand[b].y * height);
      }
      ctx.lineWidth = size * 1.24;
      ctx.stroke();
      ctx.strokeStyle = tone;
      ctx.lineWidth = size * .68;
      ctx.stroke();
      ctx.fillStyle = '#f8ffff';
      for (let joint = 0; joint < hand.length; joint++) {
        const point = hand[joint];
        ctx.beginPath();
        ctx.arc((1 - point.x) * width, point.y * height, size * (joint === 8 ? 1.3 : .68), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.shadowBlur = 0;
  }
}

export class HandInput {
  constructor(actions) {
    this.actions = actions;
    this.tracks = [];
    this.serial = 0;
    this.gather = null;
  }

  reset() {
    for (const track of this.tracks) this.drop(track);
    this.tracks = [];
    if (this.gather?.forming) this.actions.place();
    this.gather = null;
  }

  drop(track) {
    track.pinch.clear();
    if (track.sweeping) this.actions.end(track.id);
    if (track.attracting) this.actions.release(track.id);
  }

  match(hands, tags) {
    const next = [];
    const available = new Set(this.tracks);
    const pairs = hands.flatMap((hand, index) => this.tracks.map(track => {
      const delta = distance(hand[0], track.wrist);
      const labelPenalty = tags[index] && track.label && tags[index] !== track.label ? .13 : 0;
      return { track, index, gap: delta + labelPenalty, delta };
    })).sort((a, b) => a.gap - b.gap);
    for (const { track, index, delta } of pairs) {
      if (delta < .29 && available.has(track) && !next[index]) {
        next[index] = track;
        available.delete(track);
      }
    }
    for (const track of available) this.drop(track);
    for (let i = 0; i < hands.length; i++) {
      if (!next[i]) {
        const id = 'hand' + ++this.serial;
        next[i] = {
          id, palm: null, sweeping: false, attracting: false, openSince: null,
          pinch: new PinchGesture({
            begin: (p) => this.actions.begin(id, p),
            extend: (p) => this.actions.move(id, p),
            end: () => this.actions.end(id)
          })
        };
      }
      next[i].wrist = hands[i][0];
      next[i].label = tags[i];
    }
    this.tracks = next;
    return next;
  }

  accept(result, time, aspect, mode, dual) {
    const hands = result.landmarks;
    const tracks = this.match(hands, (result.handedness ?? []).map(entry => entry[0]?.categoryName));
    const meas = hands.map((hand, i) => {
      const rawPalm = average(hand[0], hand[9]);
      const current = map(rawPalm);
      const track = tracks[i];
      const previous = track.palm;
      const step = previous ? distance(previous, current) : 0;
      const smooth = previous && step < .23
        ? { x: previous.x + (current.x - previous.x) * .52, y: previous.y + (current.y - previous.y) * .52 }
        : current;
      const palmLength = Math.max(.026, distance(hand[0], hand[9]));
      const extended = [8, 12, 16, 20].filter(tip =>
        distance(hand[tip], hand[0]) > distance(hand[tip - 2], hand[0]) + palmLength * .21
      ).length;
      const open = extended >= 3 && distance(hand[4], hand[8]) > palmLength * .36;
      if (open) track.openSince ??= time;
      else track.openSince = null;
      track.palm = smooth;
      return { point: smooth, rawPalm, dx: previous ? smooth.x - previous.x : 0, dy: previous ? smooth.y - previous.y : 0,
        stable: !!previous && step < .23, open: track.openSince !== null && time - track.openSince >= 48,
        grip: extended <= 2 || distance(hand[4], hand[8]) < palmLength * .29, palmLength };
    });
    const hasPair = mode === 'ball' && hands.length === 2;
    if (mode === 'ball') this.pair(hasPair ? meas : null);
    // Keep the same primary hand if the detector changes its result ordering.
    const primary = [...tracks].sort((a, b) => Number(a.id.slice(4)) - Number(b.id.slice(4)))[0];
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i];
      const hand = meas[i];
      const usablePinch = mode === 'draw' && (dual || track === primary)
        || mode === 'stamp' && track === primary
        || mode === 'ball' && !hasPair && !this.gather && track === primary;
      if (usablePinch) track.pinch.accept(hands[i], time, aspect);
      else track.pinch.clear();

      if (mode === 'erase') {
        const canSweep = hand.open && hand.stable;
        if (canSweep && Math.abs(hand.dx) > .004 && (!track.sweeping || Math.abs(hand.dx) > Math.abs(hand.dy) * .56)) {
          if (!track.sweeping) this.actions.begin(track.id, hand.point);
          else this.actions.move(track.id, hand.point);
          track.sweeping = true;
        } else if (!canSweep && track.sweeping) {
          this.actions.end(track.id);
          track.sweeping = false;
        }
      }
      if (mode === 'snow' && track === primary && hand.open && hand.stable) {
        this.actions.weather(hand.dx, hand.dy);
      }
      if (mode === 'magic') {
        if (hand.open && hand.stable) {
          this.actions.attract(track.id, hand.point);
          track.attracting = true;
        } else if (track.attracting) {
          this.actions.release(track.id);
          track.attracting = false;
        }
      }
    }
  }

  pair(pair) {
    if (!pair) {
      if (this.gather?.forming) this.actions.place();
      this.gather = null;
      return;
    }
    const [a, b] = pair;
    if (!a.stable || !b.stable) return;
    const center = average(a.point, b.point);
    const gap = distance(a.rawPalm, b.rawPalm) / Math.max(.094, (a.palmLength + b.palmLength) * .5);
    const near = gap < 2.0, apart = gap > 2.43;
    this.gather ??= { ready: false, forming: false, apart: true, readyFrames: 0 };
    const group = this.gather;
    if (group.forming && a.open && b.open && apart) {
      this.actions.place();
      this.gather = { ready: false, forming: false, apart: true, readyFrames: 0 };
    } else if (group.forming) {
      const knead = near && group.apart && (a.grip || b.grip);
      this.actions.knead(center, knead ? 1 : 0);
      if (knead) group.apart = false;
      if (apart) group.apart = true;
    } else if (apart) {
      group.ready = true;
      group.readyFrames = 0;
    } else if (group.ready && near && (a.grip || b.grip)) {
      if (++group.readyFrames >= 2) {
        this.actions.gather(center);
        group.forming = true;
        group.apart = false;
      }
    } else {
      group.readyFrames = 0;
    }
  }
}
