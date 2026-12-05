const clamp = value => Math.max(0, Math.min(1, value));
const START_DISTANCE = .015;
const ANGLE_STEP = Math.PI / 4;

export class StraightStroke {
  constructor(point, aspect) {
    this.scaleX = Math.max(1, aspect);
    this.scaleY = Math.max(1, 1 / aspect);
    this.anchor = this.last = this.toScreen(point);
    this.lastPoint = point;
    this.point = point;
    this.axis = null;
  }

  toScreen(point) {
    return { x: point.x * this.scaleX, y: point.y * this.scaleY };
  }

  push(point) {
    return [this.follow(point)];
  }

  follow(point) {
    const sample = this.toScreen(point);
    const dx = sample.x - this.anchor.x, dy = sample.y - this.anchor.y;
    const span = Math.hypot(dx, dy);
    if (!this.axis && span >= START_DISTANCE) {
      const angle = Math.atan2(dy, dx);
      const reference = Math.round(angle / ANGLE_STEP) * ANGLE_STEP;
      const direction = Math.abs(reference - angle) < .105 ? reference : angle;
      this.axis = { x: Math.cos(direction), y: Math.sin(direction) };
      this.progress = 0;
    }

    let adjusted = sample;
    if (this.axis) {
      const along = dx * this.axis.x + dy * this.axis.y;
      const across = dy * this.axis.x - dx * this.axis.y;
      const band = .009 + Math.min(.007, Math.max(0, along) * .020);
      if (Math.abs(across) > band || along < this.progress - .017) {
        this.anchor = this.last;
        this.axis = null;
      } else {
        const bend = Math.abs(across) / band;
        const fade = clamp((1 - bend) / .30);
        const strength = (.96 - bend * bend * .54) * fade * fade * (3 - 2 * fade);
        const smallBacktrack = Math.min(.0025, Math.max(0, this.progress - along));
        this.progress = Math.max(along, this.progress - .0025);
        adjusted = {
          x: sample.x + this.axis.y * across * strength + this.axis.x * smallBacktrack,
          y: sample.y - this.axis.x * across * strength + this.axis.y * smallBacktrack
        };
      }
    }
    this.last = adjusted;
    this.lastPoint = point;
    this.point = { x: clamp(adjusted.x / this.scaleX), y: clamp(adjusted.y / this.scaleY) };
    return this.point;
  }
}

// A pinched hand can sway sideways even during a deliberate straight stroke.
// Observe its first few samples before committing them to the snow.
export class HandStraightStroke {
  constructor(point, aspect) {
    this.anchor = this.lastPoint = this.point = point;
    this.scale = { x: Math.max(1, aspect), y: Math.max(1, 1 / aspect) };
    this.pending = [];
    this.axis = null;
    this.free = false;
    this.progress = 0;
    this.drift = 0;
    this.turnSteps = 0;
    this.previous = point;
  }

  push(point) {
    if (!this.axis && !this.free && Math.hypot(
      (point.x - this.lastPoint.x) * this.scale.x,
      (point.y - this.lastPoint.y) * this.scale.y
    ) < .0016) return [];
    this.lastPoint = point;
    if (this.axis || this.free) return [this.follow(point)];

    const dx = Math.abs(point.x - this.anchor.x) * this.scale.x;
    const dy = Math.abs(point.y - this.anchor.y) * this.scale.y;
    this.pending.push(point);
    if (this.pending.length > 12) this.pending.shift();
    const span = Math.max(dx, dy);
    if (span >= .027 || (this.pending.length >= 4 && span >= .019)) return this.flush();
    return [];
  }

  flush(final = false) {
    if (!this.pending.length) return [];
    const dx = (this.lastPoint.x - this.anchor.x) * this.scale.x;
    const dy = (this.lastPoint.y - this.anchor.y) * this.scale.y;
    if (!final && Math.max(Math.abs(dx), Math.abs(dy)) < .013) return [];
    if (Math.abs(dy) >= .013 && Math.abs(dx) <= Math.abs(dy) * .48) this.axis = 'y';
    else if (Math.abs(dx) >= .013 && Math.abs(dy) <= Math.abs(dx) * .48) this.axis = 'x';
    const points = this.pending;
    this.pending = [];
    this.free = !this.axis;
    this.direction = Math.sign(this.axis === 'y' ? dy : dx);
    return points.map(point => this.follow(point));
  }

  follow(point) {
    if (this.free) return this.point = point;
    const axis = this.axis;
    const side = axis === 'x' ? 'y' : 'x';
    const along = (point[axis] - this.anchor[axis]) * this.scale[axis] * this.direction;
    const across = (point[side] - this.anchor[side]) * this.scale[side];
    const lateral = (point[side] - this.previous[side]) * this.scale[side];
    const forward = Math.abs(point[axis] - this.previous[axis]) * this.scale[axis];
    if (Math.abs(lateral) >= .0025 || forward >= .0025) {
      const turning = Math.abs(lateral) >= Math.max(.0025, forward * .55);
      const continuing = Math.sign(this.drift) === Math.sign(lateral);
      this.drift = !turning ? 0 : continuing ? this.drift + lateral : lateral;
      this.turnSteps = !turning ? 0 : continuing ? this.turnSteps + 1 : 1;
      this.previous = point;
    }
    const bend = Math.sign(this.drift) === Math.sign(across) && (
      Math.abs(across) >= .010 && this.turnSteps >= 2 && Math.abs(this.drift) >= .012
      || Math.abs(across) >= .018 && Math.abs(lateral) >= Math.max(.021, forward * 1.4)
    );
    if (this.progress > .012 && (bend || Math.abs(across) >= .039 || along < this.progress - .013)) {
      this.free = true;
      return this.point = point;
    }

    this.progress = Math.max(this.progress, along);
    this.point = { ...this.anchor, [axis]: clamp(this.anchor[axis] + this.progress * this.direction / this.scale[axis]) };
    return this.point;
  }
}
