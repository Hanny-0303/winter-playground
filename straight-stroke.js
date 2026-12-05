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
