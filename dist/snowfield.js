const SIZE = 1536;
const WORLD = 8;
const EMPTY = 128;
const RANGE = 0.105;
const VIEW_HEIGHT = 2.35;
const FORESHORTENING = 0.77;
const SLOPE = Math.sqrt(1 - FORESHORTENING ** 2);
const MIN_RADIUS = 0.032;

const vertex = `#version 300 es
void main() {
  const vec2 vertices[3] = vec2[3](vec2(-1., -1.), vec2(3., -1.), vec2(-1., 3.));
  gl_Position = vec4(vertices[gl_VertexID], 0., 1.);
}`;

const fragment = `#version 300 es
precision highp float;
uniform vec2 resolution;
uniform vec2 view;
uniform sampler2D marks;
out vec4 color;

float hash(vec2 p) {
  vec3 n = fract(p.xyx * .1031);
  n += dot(n, n.yzx + 33.33);
  return fract((n.x + n.y) * n.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), t = fract(p);
  t = t * t * (3. - 2. * t);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), t.x),
             mix(hash(i + vec2(0, 1)), hash(i + 1.), t.x), t.y);
}

float drifts(vec2 p) {
  vec2 wind = vec2(p.x + .29 * p.y, .31 * p.x - 1.14 * p.y);
  float banks = noise(wind * vec2(1.15, 1.85) + vec2(23.3, 18.1));
  float pillows = noise(wind * vec2(2.2, 3.15) + vec2(9.7, 3.1));
  float pack = noise(p * 9.2 + vec2(14.1, 4.3));
  return (banks * banks - .29) * .152 + (pillows - .5) * .033 + (pack - .5) * .007;
}

float relief(vec2 p) {
  vec2 uv = p / ${WORLD.toFixed(1)} + .5;
  if (any(lessThan(uv, vec2(.001))) || any(greaterThan(uv, vec2(.999)))) return 0.;
  return (texture(marks, uv).r * 255. - ${EMPTY.toFixed(1)}) * (${RANGE} / 127.);
}

float height(vec2 p) {
  return drifts(p) + relief(p);
}

void main() {
  vec2 screen = (gl_FragCoord.xy / resolution - .5) * view;
  vec2 plane = vec2(screen.x, screen.y / ${FORESHORTENING});
  const float tilt = ${SLOPE / FORESHORTENING};
  vec2 p = plane;
  for (int i = 0; i < 3; i++) p.y = plane.y - tilt * height(p);
  float h = height(p);
  float dent = relief(p);
  float dy = max(.0029, .62 * view.y / resolution.y);
  float dx = height(p + vec2(dy, 0)) - height(p - vec2(dy, 0));
  float dz = height(p + vec2(0, dy)) - height(p - vec2(0, dy));
  float compact = smoothstep(.003, .028, -dent);
  float crystals = noise(p * 145. + vec2(1.2, 7.4));
  float dust = noise(p * 290. + vec2(17.7, 27.8));
  float grains = noise(p * 57. + vec2(8.3, 45.1));
  float clumps = noise(p * 23. + vec2(54., 29.));
  vec2 grainNormal = vec2(
    noise((p + vec2(dy, 0)) * 117.) - noise((p - vec2(dy, 0)) * 117.),
    noise((p + vec2(0, dy)) * 117.) - noise((p - vec2(0, dy)) * 117.)
  );
  vec2 gradient = vec2(dx, dz) / (2. * dy) + grainNormal * mix(.22, .09, compact);
  vec3 normal = normalize(vec3(-gradient.x, -gradient.y, 1.));
  vec3 light = normalize(vec3(-.66, .61, .61));
  float facing = max(dot(normal, light), 0.);
  vec2 lightPath = normalize(light.xy);
  float shadow = 0.;
  for (int i = 0; i < 5; i++) {
    float t = .007 + .0088 * float(i);
    float blocker = height(p + lightPath * t) - h - t * .66;
    shadow = max(shadow, smoothstep(-.006, .008, blocker));
  }
  float fill = smoothstep(.0, .043, -dent);
  vec3 cold = vec3(.54, .65, .75);
  vec3 blue = vec3(.75, .83, .903);
  vec3 white = vec3(.994, .983, .958);
  vec3 snow = mix(blue, white, .24 + .73 * smoothstep(.16, .95, facing) * (1. - .66 * shadow));
  snow = mix(snow, cold, fill * (.31 + .20 * shadow));
  snow -= vec3(.063, .052, .041) * shadow;
  float crystalScale = clamp(resolution.y / 720., .53, 1.);
  float grainShade = (grains - .51) * .092 + (crystals - .51) * .102
                   + (dust - .5) * .083 * crystalScale + (clumps - .52) * .056;
  snow += grainShade * mix(1., .48, compact);
  float glint = smoothstep(.84, .95, crystals) * smoothstep(.37, .73, dust);
  snow += vec3(1., 1.03, 1.1) * (glint * (.21 + .16 * facing) * (1. - compact * .8));
  color = vec4(snow, 1.);
}`;

function makeProgram(gl) {
  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader));
    }
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }
  return program;
}

export class SnowField {
  pixels = new Uint8Array(SIZE * SIZE).fill(EMPTY);
  history = [];
  stroke = null;
  changed = null;
  frame = 0;

  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance'
    });
    if (!gl) throw new Error('WebGL 2 is unavailable');
    this.gl = gl;
    const program = makeProgram(gl);
    gl.useProgram(program);
    gl.bindVertexArray(gl.createVertexArray());
    this.resolution = gl.getUniformLocation(program, 'resolution');
    this.view = gl.getUniformLocation(program, 'view');
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, SIZE, SIZE, 0, gl.RED, gl.UNSIGNED_BYTE, this.pixels);
    this.redraw();
  }

  get canUndo() { return this.history.length > 0 || (this.stroke?.original.size ?? 0) > 0; }
  get canReset() { return this.canUndo; }

  redraw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  dimensions() {
    const aspect = this.canvas.clientWidth / Math.max(this.canvas.clientHeight, 1);
    const width = Math.min(VIEW_HEIGHT * aspect, WORLD - .24);
    return { width, height: width / aspect };
  }

  render() {
    const { canvas, gl } = this;
    const density = Math.min(devicePixelRatio, 1.75, Math.sqrt(1650000 / Math.max(1, canvas.clientWidth * canvas.clientHeight)));
    const pixelWidth = Math.max(1, Math.round(canvas.clientWidth * density));
    const pixelHeight = Math.max(1, Math.round(canvas.clientHeight * density));
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    const { width, height } = this.dimensions();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(this.resolution, canvas.width, canvas.height);
    gl.uniform2f(this.view, width, height);
    if (this.changed) {
      const { left, right, bottom, top } = this.changed;
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, SIZE);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, left);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, bottom);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, left, bottom, right - left + 1, top - bottom + 1,
        gl.RED, gl.UNSIGNED_BYTE, this.pixels);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      this.changed = null;
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  point(x, y) {
    const { width, height } = this.dimensions();
    const worldX = (x - .5) * width;
    const flatY = (.5 - y) * height / FORESHORTENING;
    let worldY = flatY;
    for (let i = 0; i < 3; i++) {
      worldY = flatY - SLOPE / FORESHORTENING * (drifts(worldX, worldY) + this.readHeight(worldX, worldY));
    }
    return { x: worldX, y: worldY };
  }

  readHeight(x, y) {
    const tx = (x / WORLD + .5) * SIZE - .5;
    const ty = (y / WORLD + .5) * SIZE - .5;
    const column = Math.floor(tx);
    const row = Math.floor(ty);
    if (column < 0 || column >= SIZE - 1 || row < 0 || row >= SIZE - 1) return 0;
    const index = row * SIZE + column;
    const bottom = mix(this.pixels[index], this.pixels[index + 1], tx - column);
    const top = mix(this.pixels[index + SIZE], this.pixels[index + SIZE + 1], tx - column);
    return (mix(bottom, top, ty - row) - EMPTY) * RANGE / 127;
  }

  begin(point, time) {
    this.end();
    this.stroke = { original: new Map(), point, time, radius: .049 };
    this.imprint(point, this.stroke.radius);
  }

  extend(point, time) {
    if (!this.stroke) return;
    const stroke = this.stroke;
    const distance = Math.hypot(point.x - stroke.point.x, point.y - stroke.point.y);
    if (distance < .0025) return;
    const speed = distance / Math.max(.012, (time - stroke.time) / 1000);
    const radius = mix(stroke.radius, .055 - Math.min(1, speed / 4) * (.055 - MIN_RADIUS), .28);
    const steps = Math.ceil(distance / .012);
    for (let i = 1; i <= steps; i++) {
      const progress = i / steps;
      this.imprint({
        x: mix(stroke.point.x, point.x, progress),
        y: mix(stroke.point.y, point.y, progress)
      }, mix(stroke.radius, radius, progress));
    }
    Object.assign(stroke, { point, time, radius });
  }

  end() {
    if (!this.stroke) return;
    if (this.stroke.original.size) this.history.push(this.stroke.original);
    this.stroke = null;
  }

  imprint(point, radius) {
    const x = (point.x / WORLD + .5) * SIZE - .5;
    const y = (point.y / WORLD + .5) * SIZE - .5;
    const r = radius * SIZE / WORLD;
    const extent = r * 1.45;
    const left = Math.max(0, Math.floor(x - extent));
    const right = Math.min(SIZE - 1, Math.ceil(x + extent));
    const bottom = Math.max(0, Math.floor(y - extent));
    const top = Math.min(SIZE - 1, Math.ceil(y + extent));
    if (left > right || bottom > top) return;
    for (let row = bottom; row <= top; row++) {
      for (let column = left; column <= right; column++) {
        const index = row * SIZE + column;
        const grain = ((Math.imul(column, 171313) ^ Math.imul(row, 1376312589)) >>> 3) % 71 / 70;
        const d = Math.hypot(column - x, row - y) / r + (grain - .5) * .12;
        const current = this.pixels[index];
        let next = current;
        if (d < .91) {
          const indentation = Math.pow(Math.max(0, 1 - (d / .91) ** 2), .95);
          next = Math.min(current, EMPTY - Math.round(indentation * (31 + 5 * grain)));
        } else if (d < 1.36 && current >= EMPTY) {
          const rim = Math.max(0, 1 - Math.abs(d - 1.11) / .25);
          next = Math.max(current, EMPTY + Math.round(rim ** 1.4 * (8 + 12 * grain)));
        }
        if (next === current) continue;
        if (!this.stroke.original.has(index)) this.stroke.original.set(index, current);
        this.pixels[index] = next;
      }
    }
    this.invalidate(left, right, bottom, top);
  }

  invalidate(left, right, bottom, top) {
    const previous = this.changed;
    this.changed = previous ? {
      left: Math.min(left, previous.left), right: Math.max(right, previous.right),
      bottom: Math.min(bottom, previous.bottom), top: Math.max(top, previous.top)
    } : { left, right, bottom, top };
    this.redraw();
  }

  undo() {
    this.end();
    const original = this.history.pop();
    if (!original) return;
    let left = SIZE, right = 0, bottom = SIZE, top = 0;
    for (const [index, value] of original) {
      this.pixels[index] = value;
      const column = index % SIZE, row = Math.floor(index / SIZE);
      left = Math.min(left, column);
      right = Math.max(right, column);
      bottom = Math.min(bottom, row);
      top = Math.max(top, row);
    }
    this.invalidate(left, right, bottom, top);
  }

  reset() {
    this.stroke = null;
    this.history.length = 0;
    this.pixels.fill(EMPTY);
    this.invalidate(0, SIZE - 1, 0, SIZE - 1);
  }

  restore() {
    const saved = { pixels: this.pixels, history: this.history };
    const state = new SnowField(this.canvas);
    Object.assign(state, saved);
    state.invalidate(0, SIZE - 1, 0, SIZE - 1);
    return state;
  }
}

const mix = (a, b, weight) => a + (b - a) * weight;
const fract = (value) => value - Math.floor(value);

function hash(x, y) {
  let a = fract(x * .1031), b = fract(y * .1031), c = a;
  const dot = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += dot;
  b += dot;
  c += dot;
  return fract((a + b) * c);
}

function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y);
  const a = x - i, b = y - j;
  const u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
  return mix(mix(hash(i, j), hash(i + 1, j), u), mix(hash(i, j + 1), hash(i + 1, j + 1), u), v);
}

function drifts(x, y) {
  const a = x + .29 * y, b = .31 * x - 1.14 * y;
  const banks = noise(a * 1.15 + 23.3, b * 1.85 + 18.1);
  const pillows = noise(a * 2.2 + 9.7, b * 3.15 + 3.1);
  const pack = noise(x * 9.2 + 14.1, y * 9.2 + 4.3);
  return (banks * banks - .29) * .152 + (pillows - .5) * .033 + (pack - .5) * .007;
}
