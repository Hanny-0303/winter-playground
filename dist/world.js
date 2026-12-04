import { LIGHTS, mix } from './snowfield.js?v=14';
import { STAMPS, STAMP_RADIUS, LEGACY_STAMPS } from './stamps.js?v=14';

export const STEP = 1000 / 30;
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
      case 'release':
        this.sparklers.delete(id);
        break;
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
      this.mark(operation, { ...point, r: STAMP_RADIUS, type: 'cut', depth: 1.12, mask: stamp.shape });
      this.spray(point, 11, .105, .31);
      this.onSound?.('press', .8);
      this.finish(operation);
      return;
    }
    this.end(id);
    const stroke = { mode, point, frame: this.frame, operation, radius: mode === 'erase' ? .112 : .029 * width, width, hasMark: false };
    this.strokes.set(id, stroke);
    if (mode === 'draw') {
      this.shapeGradually(operation, { ...point, type: 'cut', r: stroke.radius });
      this.onSound?.('press', .42);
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
    const radius = sweep ? .112 : mix(stroke.radius, (.036 - clamp(velocity / 3.8) * .012) * stroke.width, .23);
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
    this.onSound?.(sweep ? 'sweep' : 'draw', clamp(.13 + Math.sqrt(velocity) * .48));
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

  waveSparkler(id, point) {
    if (!this.magic) return;
    let stroke = this.sparklers.get(id);
    if (!stroke) {
      stroke = { ...point, points: [{ ...point, distance: 0, frame: this.frame }], distance: 0 };
      this.sparklers.set(id, stroke);
      this.lightTrails.push(stroke);
      this.onSound?.('spark', .43);
      return;
    }

    if (!this.lightTrails.includes(stroke)) this.lightTrails.push(stroke);
    const delta = spacing(stroke, point);
    if (delta < .003) return;
    const gain = .76 + Math.min(.24, delta);
    const x = mix(stroke.x, point.x, gain), y = mix(stroke.y, point.y, gain);
    stroke.distance += Math.hypot(x - stroke.x, y - stroke.y);
    Object.assign(stroke, { x, y });
    stroke.points.push({ x, y, distance: stroke.distance, frame: this.frame });
    if (stroke.points.length > 220) stroke.points.shift();
    for (let i = 0; i < Math.min(13, 3 + Math.ceil(delta * 21)); i++) this.spark(stroke);
    this.onSound?.('spark', clamp(.49 + delta * 2));
  }

  spark(point) {
    if (this.dust.length > 640) return;
    const angle = this.random() * Math.PI * 2;
    const speed = .25 + this.random() ** 1.52 * 1.30;
    const life = .21 + this.random() * .67;
    this.dust.push({
      x: point.x, y: point.y, z: .085, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      vz: this.random() * .87 - .15, size: .6 + this.random() * 1.25, life, total: life,
      shade: this.random() > .51 ? 1 : 0, kind: 'spark'
    });
  }

  drawSparkler(ctx, width, height, density) {
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const trail of this.lightTrails) {
      const points = trail.points;
      if (points.length < 2) continue;
      const path = [];
      let prior = this.field.project(points[0].x, points[0].y, .085);
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        const end = this.field.project(b.x, b.y, .085);
        const before = this.field.project(points[Math.max(0, i - 2)].x, points[Math.max(0, i - 2)].y, .085);
        const c = points[Math.min(points.length - 1, i + 1)];
        const after = this.field.project(c.x, c.y, .085);
        const steps = Math.max(2, Math.min(92, Math.ceil((b.distance - a.distance) * 105)));
        for (let n = 0; n <= steps; n++) {
          const t = n / steps, t2 = t * t, t3 = t2 * t;
          const curve = (v0, v1, v2, v3) =>
            .5 * (2 * v1 + (-v0 + v2) * t + (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2
              + (-v0 + 3 * v1 - 3 * v2 + v3) * t3);
          path.push({ x: curve(before.x, prior.x, end.x, after.x) * width,
            y: curve(before.y, prior.y, end.y, after.y) * height,
            phase: mix(a.distance, b.distance, t) * 39,
            opacity: clamp(1 - (this.frame - mix(a.frame, b.frame, t)) / 86) });
        }
        prior = end;
      }

      for (const [radius, lineWidth, tint] of [
        [0, 9, '217,113,28'], [9, 1.3, '255,170,65'], [-9, .95, '255,217,131'], [0, 2.0, '255,239,188']
      ]) {
        ctx.lineWidth = lineWidth * density;
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1], b = path[i];
          const rotation = this.frame * .23;
          const phase = b.phase - rotation;
          const depth = radius ? .34 + .66 * (.5 + .5 * Math.cos(phase) * Math.sign(radius)) : 1;
          const wave = radius ? .55 + .45 * Math.sin(b.phase * 1.2 - this.frame * .3) ** 2 : 1;
          const alpha = (a.opacity + b.opacity) * .5 * depth * wave * (radius ? .85 : lineWidth > 5 ? .19 : .92);
          if (alpha < .012) continue;
          const angle = Math.atan2(b.y - a.y, b.x - a.x);
          const sx = -Math.sin(angle), sy = Math.cos(angle);
          const spiral = (point) => Math.sin(point.phase - rotation) * radius * density;
          const offsetA = spiral(a), offsetB = spiral(b);
          ctx.strokeStyle = 'rgba(' + tint + ',' + alpha + ')';
          ctx.beginPath();
          ctx.moveTo(a.x + sx * offsetA, a.y + sy * offsetA);
          ctx.lineTo(b.x + sx * offsetB, b.y + sy * offsetB);
          ctx.stroke();
        }
      }
    }

    for (const p of this.sparklers.values()) {
      const screen = this.field.project(p.x, p.y, .085);
      const q = { x: screen.x * width, y: screen.y * height };
      const radius = (9 + 1.5 * Math.sin(this.frame * 1.6)) * density;
      const glowRadius = 43 * density;
      const ground = ctx.createRadialGradient(q.x, q.y, 1, q.x, q.y, glowRadius);
      ground.addColorStop(0, '#ffd19b59');
      ground.addColorStop(1, '#ffc08700');
      ctx.fillStyle = ground;
      ctx.fillRect(q.x - glowRadius, q.y - glowRadius, glowRadius * 2, glowRadius * 2);
      const halo = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, radius);
      halo.addColorStop(0, '#fffef0');
      halo.addColorStop(.27, '#ffedab');
      halo.addColorStop(.55, '#ffb444af');
      halo.addColorStop(1, '#ff970000');
      ctx.fillStyle = halo;
      ctx.fillRect(q.x - radius, q.y - radius, radius * 2, radius * 2);
    }
  }

  step() {
    this.frame++;
    this.stepBalls();
    this.stepWeather();
    this.developSnow();
    for (const point of this.sparklers.values()) {
      this.spark(point);
      this.spark(point);
      this.onSound?.('spark', .38);
    }
    for (const trail of this.lightTrails) {
      trail.points = trail.points.filter((point, index) => this.frame - point.frame < 87 || index === trail.points.length - 1);
    }
    this.lightTrails = this.lightTrails.filter(trail => this.frame - trail.points.at(-1).frame < 87);
    for (const p of this.dust) {
      p.x += p.vx * DT;
      p.y += p.vy * DT;
      p.z += p.vz * DT;
      p.vz -= (p.kind === 'dust' ? 1.15 : .92) * DT;
      p.vx *= p.kind === 'dust' ? .93 : .966;
      p.vy *= p.kind === 'dust' ? .93 : .966;
      p.life -= DT;
    }
    this.dust = this.dust.filter(p => p.life > 0 && (p.z >= 0 || p.kind === 'spark'));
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
    const palette = ['252,158,52', '255,216,136'];
    const dots = (p, alpha, glow) => {
      const screen = field.project(p.x, p.y, p.z);
      const x = screen.x * width, y = screen.y * height;
      if (x < -16 || y < -16 || x > width + 16 || y > height + 16) return;
      const r = p.size * density;
      const rgb = glow ? palette[p.shade] : snowColor;
      if (glow || p.z > .96 && p.mass < .44) {
        const radius = r * (glow ? 3.5 : 1.42);
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
        gradient.addColorStop(0, 'rgba(' + rgb + ',' + alpha + ')');
        gradient.addColorStop(.32, 'rgba(' + rgb + ',' + alpha * (glow ? .66 : .49) + ')');
        gradient.addColorStop(1, 'rgba(' + rgb + ',0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
        if (glow) {
          ctx.fillStyle = 'rgba(255,253,239,' + alpha + ')';
          ctx.beginPath();
          ctx.arc(x, y, Math.max(.7, r * .52), 0, Math.PI * 2);
          ctx.fill();
        }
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
      if (p.kind !== 'spark') return;
      const trail = field.project(p.x - p.vx * .114, p.y - p.vy * .114, p.z - p.vz * .114);
      ctx.strokeStyle = 'rgba(' + rgb + ',' + alpha * .43 + ')';
      ctx.lineWidth = r * .65;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(trail.x * width, trail.y * height);
      ctx.stroke();
    };
    for (const p of this.flakes) dots(p, (.54 + p.mass * .42) * clamp(p.z * 13), false);
    for (const p of this.dust) dots(p, p.kind === 'dust' ? clamp(p.life * 2.9) : clamp(p.life / p.total), p.kind === 'spark');
    this.drawSparkler(ctx, width, height, density);
  }
}
