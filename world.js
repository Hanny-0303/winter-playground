import { LIGHTS, mix } from './snowfield.js?v=7';
import { STAMPS } from './stamps.js';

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
    this.history = [];
    this.weather = { amount: 18, wind: -7, speed: 27 };
    this.weatherClock = 0;
    this.snowLoad = 0;
    this.flakes = [];
    this.dust = [];
    this.magic = false;
    this.magicClock = 0;
    this.orbs = [];
    this.attract = new Map();
    this.syncBalls();
  }

  random() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  handle({ t, id, x, y, mode, key, value, force }) {
    const point = { x, y };
    switch (t) {
      case 'bounds':
        this.bounds = value;
        break;
      case 'begin':
        this.begin(id, point, mode, key);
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
        if (!value) this.attract.clear();
        break;
      case 'attract':
        this.attract.set(id, point);
        break;
      case 'release':
        this.releaseMagic(id);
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

  begin(id, point, mode, key) {
    if (mode === 'ball') {
      this.grab(id, point);
      return;
    }
    if (mode !== 'draw' && mode !== 'stamp' && mode !== 'erase') return;
    const operation = this.operation();
    if (mode === 'stamp') {
      if (!STAMPS[key]) return;
      this.mark(operation, { ...point, r: .132, type: 'cut', depth: 1.12, mask: STAMPS[key].shape });
      this.spray(point, 11, .105, .31);
      this.finish(operation);
      return;
    }
    this.end(id);
    const stroke = { mode, point, frame: this.frame, operation, radius: mode === 'erase' ? .112 : .029, hasMark: false };
    this.strokes.set(id, stroke);
    if (mode === 'draw') {
      this.mark(operation, { ...point, type: 'cut', r: stroke.radius });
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
    const radius = sweep ? .112 : mix(stroke.radius, .038 - clamp(velocity / 3.5) * .013, .31);
    const increments = Math.ceil(distance / (sweep ? .084 : .066));
    const tangentX = (point.x - stroke.point.x) / distance;
    const tangentY = (point.y - stroke.point.y) / distance;
    for (let i = 1; i <= increments; i++) {
      const t = i / increments, start = (i - 1) / increments;
      this.mark(stroke.operation, {
        x: mix(stroke.point.x, point.x, t),
        y: mix(stroke.point.y, point.y, t),
        r: mix(stroke.radius, radius, t),
        fromX: mix(stroke.point.x, point.x, start), fromY: mix(stroke.point.y, point.y, start),
        fromR: mix(stroke.radius, radius, start),
        type: sweep ? 'sweep' : 'cut',
        tangentX, tangentY
      });
    }
    const grains = Math.min(9, Math.floor(distance / (sweep ? .016 : .029)));
    if (grains) this.spray(point, grains, sweep ? .09 : .031, sweep ? .43 : .13, -tangentY, tangentX);
    Object.assign(stroke, { point, frame: this.frame, radius, hasMark: true });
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
    ball.trail = { x: ball.x, y: ball.y };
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
    }
    for (let i = 0; i < this.balls.length; i++) {
      for (let j = i + 1; j < this.balls.length; j++) {
        moved = this.collide(this.balls[i], this.balls[j]) || moved;
      }
    }
    for (const ball of this.balls) {
      const trail = ball.trail;
      if (trail && ball.operation?.active && spacing(ball, trail) > .017) {
        this.mark(ball.operation, { x: ball.x, y: ball.y, fromX: trail.x, fromY: trail.y,
          r: ball.r * .46, type: 'cut', depth: .18 + ball.r * 1.9 });
        ball.trail = { x: ball.x, y: ball.y };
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
      if (closing < -.22) this.spray({ x: mix(a.x, b.x, .5), y: mix(a.y, b.y, .5) }, 17, .07, .67);
    }
    return true;
  }

  spray(point, amount, spread, energy, tangentX = 0, tangentY = 0, inward = false) {
    for (let i = 0; i < amount && this.dust.length < 450; i++) {
      const direction = this.random() * Math.PI * 2;
      const dx = Math.cos(direction), dy = Math.sin(direction);
      const radius = spread * this.random();
      const travel = inward ? -.48 : energy;
      const bias = this.random() > .5 ? .5 : -.5;
      this.dust.push({
        x: point.x + dx * radius, y: point.y + dy * radius, z: .006,
        vx: dx * travel + tangentX * bias * energy, vy: dy * travel + tangentY * bias * energy,
        vz: energy * (.28 + this.random() * .84) + .15, size: .6 + this.random() * 1.9,
        life: .24 + this.random() * .42, kind: 'dust'
      });
    }
  }

  stepWeather() {
    const rate = this.weather.amount * .78;
    const wind = this.weather.wind * .0075;
    this.weatherClock += rate * DT;
    while (this.weatherClock >= 1) {
      this.weatherClock--;
      if (this.flakes.length >= 280) break;
      const z = .18 + this.random() ** .61 * 1.3;
      const x = (this.random() - .5) * (this.bounds.width + 1.5);
      const y = (this.random() - .5) * (this.bounds.height / .77 + .65) - z * .28;
      this.flakes.push({ x, y, z, size: .65 + this.random() ** 2 * 3.35, seed: this.random() * 10,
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

  stepMagic() {
    if (this.magic) {
      this.magicClock += DT;
      if (this.magicClock >= .36 && this.orbs.length < 47) {
        this.magicClock = 0;
        const shade = Math.floor(this.random() * 4);
        const cluster = this.orbs.length < 7 ? this.orbs[0] : null;
        const x = cluster ? cluster.x + (this.random() - .5) * .85 : (this.random() - .5) * this.bounds.width * .86;
        const y = cluster ? cluster.y + (this.random() - .5) * .65 : (this.random() - .5) * this.bounds.height * .95;
        this.orbs.push({ x, y, z: .07 + this.random() * .24, size: 1 + this.random() * 2.4, shade, seed: this.random() * 12 });
      }
    }
    for (const orb of this.orbs) {
      if (!this.attract.has(orb.holder)) {
        for (const [id, hand] of this.attract) {
          if (spacing(orb, hand) < .42) {
            orb.holder = id;
            break;
          }
        }
      }
      const hand = this.attract.get(orb.holder);
      const phase = this.frame * .057 + orb.seed;
      if (hand) {
        orb.x = mix(orb.x, hand.x + Math.sin(phase) * .085, .19);
        orb.y = mix(orb.y, hand.y + Math.cos(phase * 1.1) * .070, .19);
      } else {
        orb.x += Math.sin(phase * .68) * .0019;
        orb.y += Math.cos(phase * .79) * .0017;
      }
    }
  }

  releaseMagic(id) {
    const center = this.attract.get(id);
    this.attract.delete(id);
    if (!center) return;
    const caught = this.orbs.filter(orb => orb.holder === id);
    this.orbs = this.orbs.filter(orb => orb.holder !== id);
    const count = Math.min(130, caught.length * 16);
    for (let i = 0; i < count; i++) {
      const orb = caught[i % caught.length];
      const angle = this.random() * Math.PI * 2;
      const burst = .19 + this.random() ** .77 * .85;
      const life = .66 + this.random() * .92;
      this.dust.push({
        x: mix(orb.x, center.x, .65), y: mix(orb.y, center.y, .65), z: orb.z,
        vx: Math.cos(angle) * burst, vy: Math.sin(angle) * burst, vz: (this.random() - .38) * .52,
        size: .67 + this.random() * 1.65, life, total: life, shade: orb.shade, kind: 'magic'
      });
    }
  }

  step() {
    this.frame++;
    this.stepBalls();
    this.stepWeather();
    this.stepMagic();
    for (const p of this.dust) {
      p.x += p.vx * DT;
      p.y += p.vy * DT;
      p.z += p.vz * DT;
      p.vz -= (p.kind === 'dust' ? 1.15 : .33) * DT;
      p.vx *= p.kind === 'dust' ? .93 : .966;
      p.vy *= p.kind === 'dust' ? .93 : .966;
      p.life -= DT;
    }
    this.dust = this.dust.filter(p => p.life > 0 && p.z >= 0);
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
    const palette = ['236,160,63', '87,167,234', '240,186,114', '175,131,227'];
    const dots = (p, alpha, glow) => {
      const screen = field.project(p.x, p.y, p.z);
      const x = screen.x * width, y = screen.y * height;
      if (x < -16 || y < -16 || x > width + 16 || y > height + 16) return;
      const r = p.size * density;
      const rgb = glow ? palette[p.shade] : snowColor;
      if (glow || p.z > .61) {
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
        if (p.mass > .5 && r > 1.6) {
          ctx.fillStyle = 'rgba(255,255,255,' + alpha + ')';
          ctx.shadowColor = '#7899c273';
          ctx.shadowBlur = 3 * density;
        }
        ctx.beginPath();
        ctx.ellipse(x, y, r, r * .65, p.seed ?? .7, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      if (p.kind !== 'magic') return;
      const trail = field.project(p.x - p.vx * .074, p.y - p.vy * .074, p.z - p.vz * .074);
      ctx.strokeStyle = 'rgba(' + rgb + ',' + alpha * .43 + ')';
      ctx.lineWidth = r * .65;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(trail.x * width, trail.y * height);
      ctx.stroke();
    };
    for (const p of this.flakes) dots(p, (.26 + p.mass * .54) * clamp(p.z * 10), false);
    for (const p of this.dust) dots(p, p.kind === 'dust' ? clamp(p.life * 2.1) : clamp(p.life / p.total), p.kind === 'magic');
    if (this.magic) {
      for (const orb of this.orbs) dots(orb, .53 + .27 * Math.sin(this.frame * .069 + orb.seed), true);
    }
  }
}
