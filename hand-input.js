import { PinchGesture, mapIndex } from './gestures.js?v=16';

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
  }

  match(hands, tags, time) {
    const next = [];
    const available = new Set(this.tracks);
    const pairs = hands.flatMap((hand, index) => this.tracks.map(track => {
      const delta = distance(hand[0], track.wrist);
      const labelPenalty = tags[index] && track.label && tags[index] !== track.label ? .13 : 0;
      return { track, index, gap: delta + labelPenalty, delta };
    })).sort((a, b) => a.gap - b.gap);
    for (const { track, index, delta } of pairs) {
      if (delta < .23 && available.has(track) && !next[index]) {
        next[index] = track;
        available.delete(track);
      }
    }
    const missing = [];
    for (const track of available) {
      if (time - track.seen <= (track.sweeping ? 230 : 150)) missing.push(track);
      else this.drop(track);
    }
    for (let i = 0; i < hands.length; i++) {
      if (!next[i]) {
        const id = 'hand' + ++this.serial;
        const track = { id, palm: null, sweeping: false, openSince: null };
        track.pinch = new PinchGesture({
          begin: (p) => track.mode === 'magic' ? this.actions.attract(id, p) : this.actions.begin(id, p),
          extend: (p) => track.mode === 'magic' ? this.actions.attract(id, p) : this.actions.move(id, p),
          end: () => track.mode === 'magic' ? this.actions.release(id) : this.actions.end(id)
        });
        next[i] = track;
      }
      next[i].wrist = hands[i][0];
      next[i].label = tags[i] ?? next[i].label;
      next[i].seen = time;
    }
    this.tracks = [...next, ...missing];
    return next;
  }

  accept(result, time, aspect, mode) {
    const hands = result.landmarks;
    const tracks = this.match(hands, (result.handedness ?? []).map(entry => entry[0]?.categoryName), time);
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
      const fingers = [8, 12, 16, 20].map(tip =>
        distance(hand[tip], hand[0]) > distance(hand[tip - 2], hand[0]) + palmLength * .21
      );
      const extended = fingers.filter(Boolean).length;
      const open = extended >= 3 && distance(hand[4], hand[8]) > palmLength * .41;
      const victory = fingers[0] && fingers[1] && !fingers[2] && !fingers[3]
        && distance(hand[8], hand[12]) > palmLength * .25;
      if (victory) track.vSince ??= time;
      else track.vSince = null;
      if (open) track.openSince ??= time;
      else if (!track.sweeping) track.openSince = null;
      track.palm = smooth;
      if (open) track.openAt = time;
      return { point: smooth, rawPalm, dx: previous ? smooth.x - previous.x : 0, dy: previous ? smooth.y - previous.y : 0,
        stable: !!previous && step < .14, openNow: open, open: track.openSince !== null && time - track.openSince >= 48,
        victory: track.vSince !== null && time - track.vSince >= 88,
        grip: extended <= 2 || distance(hand[4], hand[8]) < palmLength * .29, palmLength };
    });
    const hasPair = mode === 'ball' && hands.length === 2;
    if (mode === 'ball') this.pair(hasPair ? meas : null, time, aspect);
    // Keep the same primary hand if the detector changes its result ordering.
    const primary = [...tracks].sort((a, b) => Number(a.id.slice(4)) - Number(b.id.slice(4)))[0];
    const cursors = [];
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i];
      const hand = meas[i];
      const sweepMotion = mode !== 'ball' && hand.open && hand.stable && !track.pinch.drawing
        && Math.abs(hand.dx) > .0044 && Math.abs(hand.dx) > Math.abs(hand.dy) * 1.04;
      if (sweepMotion) track.sweepAt = time;
      const sweeping = mode !== 'ball' && (sweepMotion || track.sweeping
        && time - (track.openAt ?? -999) <= 220 && time - (track.sweepAt ?? -999) <= 350);
      if (sweeping) {
        track.pinch.clear();
        if (!track.sweeping) this.actions.begin(track.id, hand.point, 'erase');
        else if (hand.stable && hand.openNow) this.actions.move(track.id, hand.point);
        track.sweeping = true;
      } else if (track.sweeping) {
        this.actions.end(track.id);
        track.sweeping = false;
      }

      const snow = hand.victory && hand.stable && track === primary && mode === 'snow';
      if (snow) this.actions.weather(hand.dx, hand.dy);
      track.mode = mode;
      const usablePinch = !sweeping && !hand.victory && (mode === 'draw'
        || (mode === 'stamp' && track === primary)
        || (mode === 'ball' && !hasPair && !this.gather && track === primary)
        || mode === 'magic');
      if (usablePinch) track.pinch.accept(hands[i], time, aspect);
      else track.pinch.clear();

      const tip = track.pinch.smoothed ?? mapIndex(hands[i][8]);
      const point = sweeping || snow ? hand.point : tip;
      track.lastCursor = { ...point, id: track.id, primary: track === primary,
        state: sweeping ? 'sweep' : snow ? 'weather' : this.gather?.forming ? 'weather'
          : track.pinch.drawing ? 'down' : 'ready' };
      cursors.push(track.lastCursor);
    }
    for (const track of this.tracks) {
      if (!tracks.includes(track) && track.lastCursor && cursors.length < 2) cursors.push(track.lastCursor);
    }
    return cursors;
  }

  pair(pair, time, aspect) {
    if (!pair) {
      if (!this.gather || time - this.gather.seen <= 390) return;
      if (this.gather.forming) this.actions.place();
      this.gather = null;
      return;
    }

    const [a, b] = pair;
    const center = average(a.point, b.point);
    const dx = (a.rawPalm.x - b.rawPalm.x) * Math.min(1.6, aspect);
    const dy = a.rawPalm.y - b.rawPalm.y;
    const gap = Math.hypot(dx, dy) / Math.max(.068, (a.palmLength + b.palmLength) * .5);
    const group = this.gather ??= { seen: time, forming: false, closeFrames: 0, lastKnead: -999, gripped: false };
    group.seen = time;
    const near = gap <= 2.18;
    const apart = gap >= 2.67;
    const gripped = a.grip || b.grip;
    const bothOpen = a.open && b.open;
    const approaching = group.gap !== undefined && gap < group.gap - .038;
    group.gap = gap;

    if (!group.forming) {
      if (near && a.stable && b.stable) {
        group.closeFrames++;
        if (group.closeFrames >= 2) {
          this.actions.gather(center);
          group.forming = true;
          group.center = center;
          group.lastKnead = time;
          group.apart = false;
          group.gripped = gripped;
        }
      } else if (!near) {
        group.closeFrames = 0;
      }
      return;
    }
    if (bothOpen && apart) {
      group.releaseAt ??= time;
      if (time - group.releaseAt >= 75) {
        this.actions.place();
        this.gather = null;
      }
      return;
    }
    group.releaseAt = null;
    if (!a.stable || !b.stable || distance(group.center, center) > .22) {
      group.center = center;
      return;
    }
    let force = 0;
    if (time - group.lastKnead >= 120) {
      if (near && (group.apart || gripped && !group.gripped)) force = 1;
      else if (near && approaching && gripped) force = .27;
    }
    if (force) {
      group.lastKnead = time;
      group.apart = false;
    } else if (gap > 2.36) {
      group.apart = true;
    }
    group.gripped = gripped;
    group.center = center;
    this.actions.knead(center, force);
  }
}
