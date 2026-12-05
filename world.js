import { makeSparkleTextures, TINT_COLORS } from './sparkle-texture.js?v=28';
import { LIGHTS, mix } from './snowfield.js?v=28';
import { STAMPS, STAMP_RADIUS, LEGACY_STAMPS } from './stamps.js?v=28';

export const STEP = 1000 / 30;
export const SWEEP_RADIUS = .112;
const SPARK_TRAIL_FRAMES = 108;
const GLITTER_SPACING = .0068;
const SPARK_SPACING = .022;
const SPARK_STYLES = [
  { min: .39, spread: .47, color: '255,197,96', core: '255,232,170', rim: '167,96,25' },
  { min: .91, spread: .63, color: '255,191,72', core: '255,243,199', rim: '167,96,25' },
  { min: 1.65, spread: 1.20, color: '255,209,112', core: '255,250,219', rim: '167,96,25' }
];
// The light trail drifts gold, rose, lilac, ice and back as the wand travels.
const TINT_ORDER = [0, 1, 2, 3, 2, 1];
const TINT_LENGTH = .62;
const TINTED = TINT_COLORS.map(tint => tint ? SPARK_STYLES.map(style => ({ ...style, ...tint })) : SPARK_STYLES);
const DT = STEP / 1000;
const MAX_BALLS = 16;
const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const spacing = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const speed = (ball) => Math.hypot(ball.vx, ball.vy);

export class World {
  constructor(field, overlay) {
    this.field = field;
    this.overlay = overlay;
    this.context = overlay.getContext('2d');
    this.clear(field.dimensions());
  }

  clear(bounds) {
    this.bounds = bounds;
    this.frame = 0;
    this.seed = 1494589;
    this.nextId = 1;
    this.field.clear();
    this.field.illumination = LIGHTS.sun;
    this.field.snowfall = 0;
    this.light = 'sun';
    this.balls = [];
    this.loose = null;
    this.drag = null;
    this.strokes = new Map();
    this.timeline = [];
    this.developing = [];
    this.history = [];
    this.weather = { amount: 49, wind: -8, speed: 23 };
    this.weatherClock = 0;
    this.snowLoad = 0;
    this.flakes = [];
    this.dust = [];
    this.magic = false;
    this.sparklers = new Map();
    this.lightTrails = [];
    this.syncBalls();
  }

  random() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  handle({ t, id, x, y, mode, key, value, force, width }) {
    const point = { x, y };
    switch (t) {
      case 'bounds':
        this.bounds = value;
        break;
      case 'begin':
        this.begin(id, point, mode, key, width);
        break;
      case 'move':
        this.move(id, point);
        break;
      case 'end':
        this.end(id);
        break;
      case 'gather':
        this.gather(point);
        break;
      case 'knead':
        this.knead(point, force);
        break;
      case 'place':
        this.place();
        break;
      case 'weather':
        this.weather[key] = value;
        break;
      case 'light':
        this.light = key;
        this.field.illumination = LIGHTS[key];
        this.field.redraw();
        break;
      case 'magic':
        this.magic = value;
        if (!value) this.sparklers.clear();
        break;
      case 'attract':
        this.waveSparkler(id, point);
        break;
      case 'release': {
        const trail = this.sparklers.get(id);
        if (trail) this.burst(trail);
        this.sparklers.delete(id);
        break;
      }
      case 'undo':
        this.undo();
        break;
      case 'reset':
        this.resetSnow();
        break;
    }
  }

  operation(before = null) {
    return { active: true, before };
  }

  mark(operation, mark) {
    this.timeline.push({ operation, mark });
    this.field.imprint(mark);
  }

  finish(operation) {
    if (operation) this.history.push(operation);
  }

  get canUndo() { return this.history.length > 0; }
  get canReset() { return this.canUndo || this.strokes.size > 0 || !!this.loose || this.balls.length > 0; }

  begin(id, point, mode, key, width = 1) {
    if (mode === 'ball') {
      this.grab(id, point);
      return;
    }
    if (mode !== 'draw' && mode !== 'stamp' && mode !== 'erase') return;
    const operation = this.operation();
    if (mode === 'stamp') {
      const stamp = STAMPS[key] ?? LEGACY_STAMPS[key];
      if (!stamp) return;
      this.mark(operation, { ...point, r: STAMP_RADIUS, type: 'cut', depth: stamp.depth ?? 1.12, mask: stamp.shape });
      this.spray(point, 11, .105, .31);
      this.onSound?.('press', .8);
      this.finish(operation);
      return;
    }
    this.end(id);
    const radius = mode === 'erase' ? SWEEP_RADIUS * width : .029 * width;
    const stroke = { mode, point, frame: this.frame, operation, radius, width, hasMark: false,
      soundPoint: point, soundFrame: this.frame };
    this.strokes.set(id, stroke);
    if (mode === 'draw') {
      this.shapeGradually(operation, { ...point, type: 'cut', r: stroke.radius });
      stroke.hasMark = true;
    }
  }

  move(id, point) {
    if (this.drag?.id === id) {
      this.drag.target = point;
      return;
    }
    const stroke = this.strokes.get(id);
    if (!stroke) return;
    const distance = spacing(point, stroke.point);
    if (distance < .0025) return;
    const sweep = stroke.mode === 'erase';
    const velocity = distance / Math.max(.012, (this.frame - stroke.frame) * DT);
    const radius = sweep ? stroke.radius : mix(stroke.radius, (.036 - clamp(velocity / 3.8) * .012) * stroke.width, .23);
    const increments = Math.ceil(distance / (sweep ? .084 : .066));
    const tangentX = (point.x - stroke.point.x) / distance;
    const tangentY = (point.y - stroke.point.y) / distance;
    for (let i = 1; i <= increments; i++) {
      const t = i / increments, start = (i - 1) / increments;
      this.shapeGradually(stroke.operation, {
        x: mix(stroke.point.x, point.x, t),
        y: mix(stroke.point.y, point.y, t),
        r: mix(stroke.radius, radius, t),
        fromX: mix(stroke.point.x, point.x, start), fromY: mix(stroke.point.y, point.y, start),
        fromR: mix(stroke.radius, radius, start),
        type: sweep ? 'sweep' : 'cut',
        tangentX, tangentY, depth: sweep ? 1 : .83 + .17 * (1 - clamp(velocity / 4))
      });
    }
    const grains = Math.max(1, Math.min(14, Math.ceil(distance / (sweep ? .012 : .016))));
    this.spray(point, grains, sweep ? .073 : .025 * stroke.width, sweep ? .42 : .19,
      -tangentY, tangentX, false, sweep ? 'sweep' : 'dig');
    if (sweep) {
      this.onSound?.('sweep', clamp(.13 + Math.sqrt(velocity) * .48));
    } else {
      const audioElapsed = this.frame - stroke.soundFrame;
      if (audioElapsed > 3) {
        stroke.soundPoint = stroke.point;
        stroke.soundFrame = stroke.frame;
      }
      const travel = spacing(stroke.soundPoint, point);
      if (travel >= .009) {
        const motion = travel / Math.max(DT, (this.frame - stroke.soundFrame) * DT);
        this.onSound?.('draw', clamp(.12 + Math.sqrt(motion) * .46), id);
        stroke.soundPoint = point;
        stroke.soundFrame = this.frame;
      }
    }
    Object.assign(stroke, { point, frame: this.frame, radius, hasMark: true });
  }

  shapeGradually(operation, mark) {
    this.mark(operation, { ...mark, depth: (mark.depth ?? 1) * .26 });
    this.developing.push({ operation, mark, age: 0 });
  }

  developSnow() {
    for (const item of this.developing) {
      if (!item.operation.active) continue;
      item.age++;
      if (item.age === 2 || item.age === 4 || item.age === 6) {
        const depth = (item.mark.depth ?? 1) * (.26 + item.age * .123);
        this.mark(item.operation, { ...item.mark, depth });
      }
    }
    this.developing = this.developing.filter(item => item.age < 6 && item.operation.active);
  }

  end(id) {
    const stroke = this.strokes.get(id);
    if (stroke?.mode === 'draw') this.onSound?.('draw', 0, id);
    if (stroke?.hasMark) this.finish(stroke.operation);
    this.strokes.delete(id);
    if (this.drag?.id === id) {
      this.finish(this.drag.operation);
      this.drag = null;
    }
  }

  resetSnow() {
    for (const id of this.strokes.keys()) this.end(id);
    this.history.length = 0;
    this.timeline.length = 0;
    this.developing.length = 0;
    this.balls = [];
    this.loose = null;
    this.drag = null;
    this.dust = [];
    this.snowLoad = 0;
    this.field.snowfall = 0;
    this.field.clear();
    this.syncBalls();
  }

  undo() {
    const previous = this.history.pop();
    if (!previous) return;
    previous.active = false;
    if (previous.before) {
      this.loose = null;
      this.drag = null;
      this.balls = previous.before.map(ball => ({ ...ball }));
      this.syncBalls();
    }
    this.timeline = this.timeline.filter(({ operation }) => operation.active);
    this.field.clear();
    for (const { mark } of this.timeline) this.field.imprint(mark);
  }

  snapshotBalls() {
    return this.balls.map(ball => ({ ...ball }));
  }

  gather(point) {
    if (this.loose || this.balls.length >= MAX_BALLS) return;
    const operation = this.operation(this.snapshotBalls());
    this.loose = { ...point, r: .052, roll: 0, rough: .28, squeezes: 0, operation };
    this.mark(operation, { ...point, r: .095, type: 'cut', depth: .45 });
    this.mark(operation, { x: point.x + .056, y: point.y - .028, r: .073, type: 'cut', depth: .31 });
    this.spray(point, 38, .16, .36, 0, 0, true);
    this.onSound?.('sweep', .65);
    this.syncBalls();
  }

  knead(point, strength = 1) {
    if (!this.loose) return;
    const ball = this.loose;
    ball.x = point.x;
    ball.y = point.y;
    if (strength > 0) {
      ball.squeezes += strength;
      ball.r = .052 + .133 * (1 - Math.exp(-ball.squeezes * .21));
      ball.rough = .035 + .25 * Math.exp(-ball.squeezes * .42);
      ball.roll += .024;
      this.spray(point, 8, ball.r, .20, 0, 0, true);
      this.onSound?.('press', .37);
    }
    this.syncBalls();
  }

  place() {
    if (!this.loose) return;
    const { operation, ...ball } = this.loose;
    this.loose = null;
    Object.assign(ball, { vx: 0, vy: 0, id: this.nextId++, trail: null, operation });
    this.balls.push(ball);
    this.mark(operation, { x: ball.x, y: ball.y, r: ball.r * .75, type: 'cut', depth: .26 });
    this.finish(operation);
    this.syncBalls();
  }

  grab(id, point) {
    if (this.drag) return;
    const ball = this.field.hitBall(point.x, point.y);
    if (!ball || ball === this.loose) return;
    const operation = this.operation(this.snapshotBalls());
    this.drag = { id, ball, target: point, offset: { x: ball.x - point.x, y: ball.y - point.y }, operation };
    ball.operation = operation;
    ball.trail = { x: ball.x, y: ball.y, r: ball.r };
  }

  syncBalls() {
    this.field.balls = this.loose ? [...this.balls, this.loose] : this.balls;
    this.field.redraw();
  }

  stepBalls() {
    const held = this.drag?.ball;
    let moved = false;
    const width = this.bounds.width * .5;
    const length = this.bounds.height * .5 / .77;
    for (const ball of this.balls) {
      if (ball === held) {
        const drag = this.drag;
        ball.vx = clamp((drag.target.x + drag.offset.x - ball.x) * 17, -2.3, 2.3);
        ball.vy = clamp((drag.target.y + drag.offset.y - ball.y) * 17, -2.3, 2.3);
      }
      if (speed(ball) < .014) {
        ball.vx = ball.vy = 0;
        continue;
      }
      const beforeX = ball.x, beforeY = ball.y;
      ball.x = clamp(ball.x + ball.vx * DT, -width + ball.r, width - ball.r);
      ball.y = clamp(ball.y + ball.vy * DT, -length + ball.r, length - ball.r);
      if (ball !== held) {
        ball.vx *= ball.x <= -width + ball.r || ball.x >= width - ball.r ? -.41 : .966 - .065 * ball.r;
        ball.vy *= ball.y <= -length + ball.r || ball.y >= length - ball.r ? -.41 : .966 - .065 * ball.r;
      }
      const distance = Math.hypot(ball.x - beforeX, ball.y - beforeY);
      moved ||= distance > .0001;
      ball.roll += distance * (ball.vx >= 0 ? 1 : -1);
      if (distance > .0004) {
        const fresh = clamp(1 + this.field.readHeight(ball.x, ball.y) * 58, .02, 1);
        const volume = distance * ball.r * (.0057 * fresh + .0003);
        ball.r = Math.min(.217, Math.cbrt(ball.r ** 3 + volume));
        if (distance > .008 && this.frame % 2 === 0) {
          this.spray(ball, 4, ball.r * .55, .19, 0, 0, true, 'pack');
          this.onSound?.('roll', clamp(speed(ball) * .43));
        }
      }
    }
    for (let i = 0; i < this.balls.length; i++) {
      for (let j = i + 1; j < this.balls.length; j++) {
        moved = this.collide(this.balls[i], this.balls[j]) || moved;
      }
    }
    for (const ball of this.balls) {
      const trail = ball.trail;
      if (trail && ball.operation?.active && spacing(ball, trail) > .007) {
        this.mark(ball.operation, { x: ball.x, y: ball.y, fromX: trail.x, fromY: trail.y,
          r: ball.r * .63, fromR: (trail.r ?? ball.r) * .63, type: 'cut', depth: .45 + ball.r * 2.1 });
        ball.trail = { x: ball.x, y: ball.y, r: ball.r };
      }
    }
    if (moved) this.syncBalls();
  }

  collide(a, b) {
    const distance = spacing(a, b), overlap = a.r + b.r - distance;
    if (overlap < .0004) return false;
    const nx = distance > .0001 ? (b.x - a.x) / distance : 1;
    const ny = distance > .0001 ? (b.y - a.y) / distance : 0;
    const wa = 1 / a.r ** 3, wb = 1 / b.r ** 3;
    const separation = (overlap + .0003) / (wa + wb);
    a.x -= nx * separation * wa;
    a.y -= ny * separation * wa;
    b.x += nx * separation * wb;
    b.y += ny * separation * wb;
    const closing = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (closing < 0) {
      const impulse = -closing * 1.34 / (wa + wb);
      a.vx -= nx * impulse * wa;
      a.vy -= ny * impulse * wa;
      b.vx += nx * impulse * wb;
      b.vy += ny * impulse * wb;
      const impact = this.drag?.ball === a ? a.operation
        : this.drag?.ball === b ? b.operation : speed(a) > speed(b) ? a.operation : b.operation;
      a.operation = b.operation = impact;
      a.trail ??= { x: a.x, y: a.y };
      b.trail ??= { x: b.x, y: b.y };
      if (closing < -.22) {
        this.spray({ x: mix(a.x, b.x, .5), y: mix(a.y, b.y, .5) }, 17, .07, .67);
        this.onSound?.('press', clamp(-closing * .53));
      }
    }
    return true;
  }

  spray(point, amount, spread, energy, tangentX = 0, tangentY = 0, inward = false, detail = 'dust') {
    for (let i = 0; i < amount && this.dust.length < 450; i++) {
      const direction = this.random() * Math.PI * 2;
      const dx = Math.cos(direction), dy = Math.sin(direction);
      const radius = spread * this.random();
      const travel = inward ? -.48 : energy;
      const bias = this.random() > .5 ? 1 : -1;
      const side = detail === 'sweep' || detail === 'dig' ? bias * energy * .86 : bias * energy * .45;
      this.dust.push({
        x: point.x + dx * radius, y: point.y + dy * radius, z: .006,
        vx: dx * travel + tangentX * side, vy: dy * travel + tangentY * side,
        vz: energy * (.28 + this.random() * .84) + .15, size: .6 + this.random() * 1.9,
        life: .27 + this.random() * .50, kind: 'dust', detail
      });
    }
  }

  stepWeather() {
    const rate = this.weather.amount * 1.25;
    const wind = this.weather.wind * .0075;
    this.weatherClock += rate * DT;
    while (this.weatherClock >= 1) {
      this.weatherClock--;
      if (this.flakes.length >= 280) break;
      const layer = this.random();
      const z = .18 + layer ** .66 * 1.38;
      const x = (this.random() - .5) * (this.bounds.width + 1.5);
      const y = (this.random() - .5) * (this.bounds.height / .77 + .65) - z * .28;
      this.flakes.push({ x, y, z, size: .72 + layer ** 1.58 * 5.6 + this.random() * 1.4, seed: this.random() * 10,
        fast: .62 + this.random() * .85, mass: this.random() });
    }
    for (const flake of this.flakes) {
      flake.x += (wind * flake.fast + Math.sin(this.frame * .071 + flake.seed) * .14) * DT;
      flake.y += Math.cos(this.frame * .027 + flake.seed) * .061 * DT;
      flake.z -= (.19 + this.weather.speed * .0105) * flake.fast * DT;
      if (flake.z > .43) continue;
      const sphere = this.balls.find(ball => flake.z < ball.r * 1.85 && spacing(flake, ball) < ball.r * .85);
      if (flake.z <= 0 || sphere) {
        flake.landed = true;
        this.snowLoad = Math.min(.84, this.snowLoad + .00012 * (this.weather.amount / 36));
      }
    }
    this.flakes = this.flakes.filter(flake => !flake.landed);
    if (Math.abs(this.snowLoad - this.field.snowfall) > .007) {
      this.field.snowfall = this.snowLoad;
      this.field.redraw();
    }
  }

  tintAt(travel = 0, jitter = 0) {
    return TINT_ORDER[Math.floor(travel / TINT_LENGTH + jitter) % TINT_ORDER.length];
  }

  waveSparkler(id, point) {
    if (!this.magic) return;
    let stroke = this.sparklers.get(id);
    if (!stroke) {
      stroke = { ...point, frame: this.frame, stars: [], unfinishedSparks: 0, unfinishedGlitter: 0, travel: 0 };
      this.sparklers.set(id, stroke);
      this.lightTrails.push(stroke);
      for (let i = 0; i < 7; i++) this.spark(point);
      this.onSound?.('spark', .43);
      return;
    }

    if (!this.lightTrails.includes(stroke)) this.lightTrails.push(stroke);
    const delta = spacing(stroke, point);
    if (delta < .003) return;
    const from = { x: stroke.x, y: stroke.y };
    const { x, y } = point;
    Object.assign(stroke, { x, y, frame: this.frame });
    this.seedGlitter(stroke, from, point, delta);
    const first = SPARK_SPACING - stroke.unfinishedSparks;
    stroke.unfinishedSparks = (stroke.unfinishedSparks + delta) % SPARK_SPACING;
    const expected = 1 + Math.floor((delta - first) / SPARK_SPACING);
    const count = Math.min(34, expected);
    const stride = expected > count ? (delta - first) / (count - 1) : SPARK_SPACING;
    for (let i = 0; i < count; i++) {
      const t = (first + i * stride) / delta;
      this.spark({ x: mix(from.x, x, t), y: mix(from.y, y, t) },
        this.tintAt(stroke.travel + first + i * stride, this.random() * .7));
    }
    stroke.travel += delta;
    this.onSound?.('spark', clamp(.49 + delta * 2));
  }

  seedGlitter(stroke, from, to, distance) {
    const first = GLITTER_SPACING - stroke.unfinishedGlitter;
    stroke.unfinishedGlitter = (stroke.unfinishedGlitter + distance) % GLITTER_SPACING;
    const count = 1 + Math.floor((distance - first) / GLITTER_SPACING);
    const dx = (to.x - from.x) / distance, dy = (to.y - from.y) / distance;
    for (let i = 0; i < count; i++) {
      const offset = first + i * GLITTER_SPACING;
      const along = (offset + (this.random() - .5) * GLITTER_SPACING * .86) / distance;
      const x = mix(from.x, to.x, along), y = mix(from.y, to.y, along);
      const travel = stroke.travel + offset;
      this.addGlitter(stroke, x, y, dx, dy, false, travel);
      if (this.random() > .28) this.addGlitter(stroke, x, y, dx, dy, true, travel);
    }
  }

  addGlitter(stroke, x, y, dx, dy, outer, travel) {
    const side = (this.random() - .5) * (outer ? .083 : .036);
    const chance = this.random();
    const shade = chance < .54 || outer ? 0 : chance < .90 ? 1 : 2;
    const size = shade === 2 ? 5.1 + this.random() * 4.4 : 2.0 + this.random() * (shade === 0 ? 2.6 : 4.2);
    const drift = side * (outer ? .54 : .23);
    stroke.stars.push({
      x: x - dy * side, y: y + dx * side, vx: -dy * drift, vy: dx * drift,
      z: .085 + (this.random() - .5) * .023, frame: this.frame,
      life: SPARK_TRAIL_FRAMES * (.56 + this.random() * .44),
      phase: this.random() * Math.PI * 2, size, shade,
      tint: this.tintAt(travel, this.random() * .7),
      rise: this.random() * .05
    });
  }

  spark(point, tint = 0) {
    if (this.dust.length >= 640) return;
    const chance = this.random();
    const shade = chance < .64 ? 0 : chance < .92 ? 1 : 2;
    const style = SPARK_STYLES[shade];
    const angle = this.random() * Math.PI * 2;
    const speed = .14 + this.random() ** 1.5 * .79;
    const life = .36 + this.random() * .69 + (shade === 0 ? .06 : 0);
    this.dust.push({
      x: point.x, y: point.y, z: .085, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      vz: this.random() * .64 - .17, size: style.min + this.random() * style.spread, life, total: life,
      shade, angle, kind: 'spark', tint
    });
  }

  // A small firework when the wand is let go: a bright flash and two shells of sparks that sag as they fall.
  burst(point) {
    const travel = point.travel ?? 0;
    const count = Math.min(46, 28 + Math.floor(travel * 12));
    const base = this.tintAt(travel);
    const streak = { x: point.x, y: point.y, frame: this.frame, stars: [], burst: true };
    this.lightTrails.push(streak);
    const turn = this.random() * Math.PI * 2;
    for (let i = 0; i < count && this.dust.length < 760; i++) {
      const outer = i % 3 !== 0;
      const angle = turn + i / count * Math.PI * 2 + (this.random() - .5) * .2;
      const speed = (outer ? .96 : .52) * (.9 + this.random() * .2);
      const life = (outer ? 1.0 : .78) + this.random() * .42;
      const shade = i % 6 === 1 ? 2 : 1;
      const style = SPARK_STYLES[shade];
      this.dust.push({
        x: point.x, y: point.y, z: .085,
        vx: Math.cos(angle) * speed, vy: (this.random() - .5) * .14, vz: Math.sin(angle) * speed / .64 + .1,
        size: style.min + this.random() * style.spread, life, total: life, shade, angle, kind: 'spark',
        tint: outer ? base : 0, streak
      });
    }
    this.onSound?.('spark', .9);
  }

  shed(p) {
    const trail = p.streak;
    if (trail.stars.length > 360) return;
    trail.stars.push({
      x: p.x, y: p.y, vx: 0, vy: 0, z: p.z, rise: 0, frame: this.frame, life: 22 + this.random() * 20,
      phase: this.random() * Math.PI * 2, size: 1.7 + this.random() * 2.2, shade: 0, tint: p.tint
    });
  }

  drawSparkler(ctx, width, height, density) {
    if (!this.lightTrails.length) return;
    this.sparkleTextures ??= makeSparkleTextures();
    const { stars: sprites, halo } = this.sparkleTextures;
    const active = new Set(this.sparklers.values());
    for (const trail of this.lightTrails) {
      for (const star of trail.stars) {
        const elapsed = this.frame - star.frame;
        const age = elapsed / star.life;
        const twinkle = Math.sin(star.phase + elapsed * .62) ** 2;
        const alpha = (1 - age ** 1.42) * (.52 + .48 * twinkle);
        if (alpha < .026) continue;
        const time = elapsed * DT;
        const point = this.field.project(star.x + star.vx * time, star.y + star.vy * time,
          star.z + time * ((star.rise ?? 0) - .012));
        const x = point.x * width, y = point.y * height;
        if (x < -20 || y < -20 || x > width + 20 || y > height + 20) continue;
        const pulse = star.shade === 2 ? .8 + .4 * twinkle : 1;
        const size = star.size * density * (.72 + .28 * (1 - age)) * pulse;
        ctx.globalAlpha = alpha;
        ctx.drawImage(sprites[(star.tint ?? 0) * 3 + star.shade], x - size / 2, y - size / 2, size, size);
      }

      const lit = active.has(trail);
      const headAge = this.frame - trail.frame;
      if (!lit && headAge > 9) continue;
      const screen = this.field.project(trail.x, trail.y, .085);
      const x = screen.x * width, y = screen.y * height;
      if (trail.burst) {
        const fade = clamp(1 - headAge / 9);
        const flash = (46 + headAge * 7) * density;
        ctx.globalAlpha = fade * .9;
        ctx.drawImage(halo, x - flash, y - flash, flash * 2, flash * 2);
        const core = (24 - headAge) * density;
        ctx.globalAlpha = fade;
        ctx.drawImage(sprites[2], x - core / 2, y - core / 2, core, core);
        continue;
      }
      const fade = lit ? 1 : clamp(1 - headAge / 10);
      const aura = (40 + Math.sin(this.frame * .5) * 5) * density;
      ctx.globalAlpha = fade * .9;
      ctx.drawImage(halo, x - aura, y - aura, aura * 2, aura * 2);
      const size = (11.8 + Math.sin(this.frame * .96) * 2.4) * density;
      ctx.globalAlpha = fade;
      ctx.drawImage(sprites[this.tintAt(trail.travel) * 3 + 2], x - size / 2, y - size / 2, size, size);
    }
    ctx.globalAlpha = 1;
  }

  step() {
    this.frame++;
    this.stepBalls();
    this.stepWeather();
    this.developSnow();
    for (const point of this.sparklers.values()) {
      const tint = this.tintAt(point.travel);
      this.spark(point, tint);
      if (this.frame % 3 === 0) this.spark(point, tint);
      this.onSound?.('spark', .38);
    }
    for (const trail of this.lightTrails) {
      trail.stars = trail.stars.filter(star => this.frame - star.frame < star.life);
    }
    const lit = new Set(this.sparklers.values());
    this.lightTrails = this.lightTrails.filter(trail => lit.has(trail)
      || trail.stars.length || this.frame - trail.frame <= 9);
    for (const p of this.dust) {
      p.x += p.vx * DT;
      p.y += p.vy * DT;
      p.z += p.vz * DT;
      if (p.streak) p.vz *= .966;
      p.vz -= (p.kind === 'dust' ? 1.15 : .92) * DT;
      p.vx *= p.kind === 'dust' ? .93 : .966;
      p.vy *= p.kind === 'dust' ? .93 : .966;
      p.life -= DT;
      if (p.streak && this.frame % 2 === 0 && p.life > .2) this.shed(p);
    }
    this.dust = this.dust.filter(p => p.life > 0 && (p.z >= 0 || p.kind === 'spark'));
  }

  drawSpark(ctx, field, p, x, y, width, height, density) {
    const age = p.life / p.total;
    const alpha = age ** .62;
    const radius = p.size * density * (.68 + .32 * age);
    const { color, core, rim } = TINTED[p.tint ?? 0][p.shade];

    if (p.shade > 0) {
      const glowRadius = radius * (p.shade === 2 ? 3.6 : 2.6);
      const glow = ctx.createRadialGradient(x, y, 0, x, y, glowRadius);
      glow.addColorStop(0, 'rgba(' + core + ',' + alpha + ')');
      glow.addColorStop(.33, 'rgba(' + color + ',' + alpha * .62 + ')');
      glow.addColorStop(1, 'rgba(' + color + ',0)');
      ctx.fillStyle = glow;
      ctx.fillRect(x - glowRadius, y - glowRadius, glowRadius * 2, glowRadius * 2);

      const tail = p.shade === 2 ? .079 : .046;
      const start = field.project(p.x - p.vx * tail, p.y - p.vy * tail, p.z - p.vz * tail);
      ctx.strokeStyle = 'rgba(' + color + ',' + alpha * .60 + ')';
      ctx.lineWidth = Math.max(.60, radius * .46);
      ctx.beginPath();
      ctx.moveTo(start.x * width, start.y * height);
      ctx.lineTo(x, y);
      ctx.stroke();
    }

    if (p.shade === 2 && age > .39) {
      const dx = Math.cos(p.angle), dy = Math.sin(p.angle);
      ctx.strokeStyle = 'rgba(' + core + ',' + alpha * .93 + ')';
      ctx.lineWidth = Math.max(.60, radius * .32);
      ctx.beginPath();
      ctx.moveTo(x - dx * radius * 2.0, y - dy * radius * 2.0);
      ctx.lineTo(x + dx * radius * 2.0, y + dy * radius * 2.0);
      ctx.moveTo(x + dy * radius * 1.4, y - dx * radius * 1.4);
      ctx.lineTo(x - dy * radius * 1.4, y + dx * radius * 1.4);
      ctx.stroke();
    }

    const dotRadius = Math.max(.40 * density, radius * (p.shade === 0 ? 1 : .54));
    ctx.fillStyle = 'rgba(' + rim + ',' + alpha * .48 + ')';
    ctx.beginPath();
    ctx.arc(x, y, dotRadius + .36 * density, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(' + (p.shade === 0 ? color : core) + ',' + alpha + ')';
    ctx.beginPath();
    ctx.arc(x, y, dotRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  drawOverlay() {
    const { overlay, context: ctx, field } = this;
    const { width, height, clientWidth } = field.canvas;
    if (overlay.width !== width) overlay.width = width;
    if (overlay.height !== height) overlay.height = height;
    if (width < 2 || height < 2) return;
    const density = width / Math.max(1, clientWidth);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
    const light = this.field.illumination ?? LIGHTS.sun;
    const snowColor = light.sun.map((component, index) =>
      Math.round((component * .77 + light.sky[index] * .23) * 255)).join(',');
    const dots = (p, alpha) => {
      const screen = field.project(p.x, p.y, p.z);
      const x = screen.x * width, y = screen.y * height;
      if (x < -16 || y < -16 || x > width + 16 || y > height + 16) return;
      if (p.kind === 'spark') {
        this.drawSpark(ctx, field, p, x, y, width, height, density);
        return;
      }
      const r = p.size * density;
      const rgb = snowColor;
      if (p.z > .96 && p.mass < .44) {
        const radius = r * 1.42;
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
        gradient.addColorStop(0, 'rgba(' + rgb + ',' + alpha + ')');
        gradient.addColorStop(.32, 'rgba(' + rgb + ',' + alpha * .49 + ')');
        gradient.addColorStop(1, 'rgba(' + rgb + ',0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      } else {
        ctx.fillStyle = 'rgba(' + rgb + ',' + alpha + ')';
        if (p.mass !== undefined && r > 1.1) {
          ctx.fillStyle = 'rgba(255,255,255,' + alpha + ')';
          ctx.shadowColor = '#3c639878';
          ctx.shadowBlur = 3 * density;
        }
        const turn = (p.seed ?? .7) + this.frame * .014;
        ctx.beginPath();
        if (p.mass > .57 && r > 2.95) {
          ctx.lineWidth = Math.max(.9, r * .27);
          ctx.strokeStyle = 'rgba(252,254,255,' + alpha + ')';
          for (let i = 0; i < 6; i++) {
            const angle = turn + i * Math.PI / 3;
            const length = r * (.73 + (i % 3) * .19);
            ctx.moveTo(x, y);
            ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
          }
          ctx.stroke();
        } else {
          ctx.ellipse(x, y, r, r * (p.mass === undefined ? .65 : .70), turn, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.shadowBlur = 0;
      }
    };
    for (const p of this.flakes) dots(p, (.54 + p.mass * .42) * clamp(p.z * 13));
    for (const p of this.dust) dots(p, clamp(p.life * 2.9));
    this.drawSparkler(ctx, width, height, density);
  }
}
