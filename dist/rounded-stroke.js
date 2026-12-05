const clamp = value => Math.max(0, Math.min(1, value));
const vector = (a, b) => ({ x: b.x - a.x, y: b.y - a.y });
const length = v => Math.hypot(v.x, v.y);
const dot = (a, b) => a.x * b.x + a.y * b.y;
const cross = (a, b) => a.x * b.y - a.y * b.x;

function tangent(adjacent, chord, corner) {
  const size = length(adjacent), span = length(chord);
  if (size < .001 || dot(adjacent, chord) / (size * span) < corner) return chord;
  const x = chord.x / span + adjacent.x / size;
  const y = chord.y / span + adjacent.y / size;
  const unit = Math.hypot(x, y);
  const reach = Math.min(span, size * 2.2);
  return { x: x * reach / unit, y: y * reach / unit };
}

export class RoundedStroke {
  constructor(first, aspect, corner = .57) {
    this.corner = corner;
    this.scaleX = Math.max(1, aspect);
    this.scaleY = Math.max(1, 1 / aspect);
    this.current = this.screen(first);
    this.previous = this.current;
    this.pending = null;
  }

  screen(point) {
    return { x: point.x * this.scaleX, y: point.y * this.scaleY };
  }

  output(point) {
    return { x: clamp(point.x / this.scaleX), y: clamp(point.y / this.scaleY) };
  }

  push(point) {
    const sample = this.screen(point);
    const last = this.pending ?? this.current;
    if (length(vector(last, sample)) < .0024) return null;
    const points = this.commit(sample);
    this.pending = sample;
    return points;
  }

  flush() {
    return this.commit(null);
  }

  commit(next) {
    const { previous: prior, current: start, pending: end } = this;
    if (!end) return [];
    this.previous = start;
    this.current = end;
    this.pending = null;

    const chord = vector(start, end);
    const span = length(chord);
    const from = tangent(vector(prior, start), chord, this.corner);
    const to = next ? tangent(vector(end, next), chord, this.corner) : chord;
    const bend = (Math.abs(cross(chord, from)) + Math.abs(cross(chord, to))) / span;
    if (bend < .0010) return [this.output(end)];

    const steps = Math.min(42, Math.max(3, Math.ceil(span / .008), Math.ceil(bend / .0021)));
    const points = [];
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, s = 1 - t;
      const travel = t * t * (3 - 2 * t);
      const depart = t * s * s, arrive = -t * t * s;
      points.push(this.output({
        x: start.x + chord.x * travel + from.x * depart + to.x * arrive,
        y: start.y + chord.y * travel + from.y * depart + to.y * arrive
      }));
    }
    return points;
  }
}
