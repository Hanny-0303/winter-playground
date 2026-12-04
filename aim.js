import { STAMPS, STAMP_RADIUS } from './stamps.js?v=18';

const SIZE = 96;

export class Aim {
  constructor(layer, outline) {
    this.layer = layer;
    this.outline = outline;
    this.bitmaps = new Map();
    this.elements = [document.createElement('i'), document.createElement('i')];
    layer.append(...this.elements);
    for (const cursor of this.elements) cursor.hidden = true;
  }

  hands(cursors, width, drawing, sweepFootprint) {
    for (const [index, element] of this.elements.entries()) {
      const cursor = cursors[index];
      element.hidden = !cursor;
      if (!cursor) continue;
      element.dataset.state = cursor.state;
      const diameter = drawing ? 14 + width * 6 : 20;
      const footprint = (cursor.state === 'sweep' || cursor.swept) ? sweepFootprint : { width: diameter, height: diameter };
      const coordinate = (value, size) => {
        const inset = Math.min(30, size * .5 + 3) + 'px';
        return 'clamp(' + inset + ', ' + value * 100 + '%, calc(100% - ' + inset + '))';
      };
      element.style.left = coordinate(cursor.x, footprint.width);
      element.style.top = coordinate(cursor.y, footprint.height);
      element.style.setProperty('--aim-width', footprint.width + 'px');
      element.style.setProperty('--aim-height', footprint.height + 'px');

    }
  }

  stamp(field, screen, name) {
    if (!screen) {
      this.outline.hidden = true;
      return;
    }
    const bitmap = this.bitmap(name);
    const center = field.point(screen.x, screen.y);
    const left = field.project(center.x - STAMP_RADIUS, center.y).x;
    const right = field.project(center.x + STAMP_RADIUS, center.y).x;
    const top = field.project(center.x, center.y + STAMP_RADIUS).y;
    const bottom = field.project(center.x, center.y - STAMP_RADIUS).y;
    const w = field.canvas.clientWidth, h = field.canvas.clientHeight;
    const width = Math.max(20, (right - left) * w);
    const height = Math.max(18, (bottom - top) * h);
    const dpr = Math.min(2, devicePixelRatio);
    if (this.outline.width !== Math.ceil(width * dpr)) this.outline.width = Math.ceil(width * dpr);
    if (this.outline.height !== Math.ceil(height * dpr)) this.outline.height = Math.ceil(height * dpr);
    this.outline.style.left = left * w + 'px';
    this.outline.style.top = top * h + 'px';
    this.outline.style.width = width + 'px';
    this.outline.style.height = height + 'px';
    const ctx = this.outline.getContext('2d');
    ctx.clearRect(0, 0, this.outline.width, this.outline.height);
    ctx.drawImage(bitmap, 0, 0, this.outline.width, this.outline.height);
    this.outline.hidden = false;
  }

  bitmap(name) {
    if (this.bitmaps.has(name)) return this.bitmaps.get(name);
    const bitmap = document.createElement('canvas');
    bitmap.width = bitmap.height = SIZE;
    const ctx = bitmap.getContext('2d');
    const pixels = ctx.createImageData(SIZE, SIZE);
    const shape = STAMPS[name].shape;
    for (let row = 0; row < SIZE; row++) {
      for (let col = 0; col < SIZE; col++) {
        const d = shape((col + .5) * 2 / SIZE - 1, 1 - (row + .5) * 2 / SIZE);
        if (d > 1.04) continue;
        const index = (row * SIZE + col) * 4;
        pixels.data[index] = 40;
        pixels.data[index + 1] = 103;
        pixels.data[index + 2] = 143;
        pixels.data[index + 3] = d > .81 ? 138 : 52;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    this.bitmaps.set(name, bitmap);
    return bitmap;
  }
}
