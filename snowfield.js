const SIZE = 1536;
const WORLD = 8;
const EMPTY = 128;
const RANGE = 0.105;
const VIEW_HEIGHT = 2.35;
const FORESHORTENING = 0.77;
const SLOPE = Math.sqrt(1 - FORESHORTENING ** 2);
const MAX_BALLS = 20;
const INV_GRID = WORLD / SIZE;
export const mix = (a, b, weight) => a + (b - a) * weight;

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
uniform int ballCount;
uniform vec4 balls[20];
uniform vec2 ballStyles[20];
uniform vec3 skyLight;
uniform vec3 sunLight;
uniform vec3 sunDirection;
uniform float snowfall;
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
  vec2 wind = vec2(p.x + .38 * p.y, .31 * p.x - 1.14 * p.y);
  float warp = noise(wind * .91 + vec2(2.4, 4.9));
  float banks = noise(wind * vec2(.84, 1.28) + vec2(23.3, 18.1) + warp * .44);
  float pillows = noise(wind * vec2(1.7, 2.97) + vec2(9.7, 3.1));
  float pack = noise(p * 8.2 + vec2(14.1, 4.3));
  return (banks * banks - .29) * .245 + (pillows - .5) * .035 + (pack - .5) * .004;
}

float relief(vec2 p) {
  vec2 uv = p / ${WORLD.toFixed(1)} + .5;
  if (any(lessThan(uv, vec2(.001))) || any(greaterThan(uv, vec2(.999)))) return 0.;
  return (texture(marks, uv).r * 255. - ${EMPTY.toFixed(1)}) * (${RANGE} / 127.);
}

float height(vec2 p) {
  return drifts(p) + relief(p) * (1. - snowfall * .38);
}

vec3 powder(vec2 p, float facing, float shadow, float compact, float depth) {
  float speck = noise(p * 238. + vec2(1.2, 7.4));
  float powder = noise(p * 134. + vec2(8.3, 45.1));
  float crystals = noise(p * 414. + vec2(17.7, 27.8));
  float clump = noise(p * 48. + vec2(54., 29.));
  float fine = clamp(resolution.y / 800., .43, 1.);
  float grain = (speck - .5) * .055 + (powder - .5) * .037
               + (crystals - .5) * fine * .031 + (clump - .5) * .025;
  float glitter = smoothstep(.78, .96, crystals) * smoothstep(.69, .86, speck);
  float facets = smoothstep(.82, .97, noise(p * 191. + vec2(31.7, 9.)));
  glitter += facets * smoothstep(.61, .88, powder) * .75;
  float direct = smoothstep(.02, .86, facing) * (1. - shadow * .88);
  vec3 lit = mix(skyLight, sunLight, .14 + .86 * direct);
  lit *= 1. - compact * mix(.069, .25, shadow) - depth * .10;
  lit += grain * mix(1., .44, compact);
  lit += vec3(.81, .94, 1.) * glitter * (.28 + .30 * direct) * (1. - .85 * compact);
  return lit;
}

void main() {
  vec2 screen = (gl_FragCoord.xy / resolution - .5) * view;
  vec2 plane = vec2(screen.x, screen.y / ${FORESHORTENING});
  const float tilt = ${SLOPE / FORESHORTENING};
  vec2 p = plane;
  for (int i = 0; i < 4; i++) p.y = plane.y - tilt * drifts(p);
  float h = drifts(p);
  float affected = abs(relief(p)) + abs(relief(p + vec2(0., .023)))
      + abs(relief(p + vec2(0., .046))) + abs(relief(p - vec2(0., .023)));
  if (affected > .00025) {
    float top = h + .041;
    float upper = top;
    for (int sampleIndex = 1; sampleIndex <= 11; sampleIndex++) {
      float lower = top - float(sampleIndex) * .0105;
      vec2 q = vec2(plane.x, plane.y - tilt * lower);
      if (height(q) >= lower) {
        for (int division = 0; division < 5; division++) {
          float midpoint = (lower + upper) * .5;
          vec2 testAt = vec2(plane.x, plane.y - tilt * midpoint);
          if (height(testAt) >= midpoint) lower = midpoint;
          else upper = midpoint;
        }
        h = (lower + upper) * .5;
        p.y = plane.y - tilt * h;
        break;
      }
      upper = lower;
    }
  }
  float dent = relief(p);
  float eps = max(.0052, .87 * view.y / resolution.y);
  float dx = height(p + vec2(eps, 0)) - height(p - vec2(eps, 0));
  float dz = height(p + vec2(0, eps)) - height(p - vec2(0, eps));
  float compact = smoothstep(.004, .037, -dent);
  vec2 grainNormal = vec2(
    noise((p + vec2(eps, 0)) * 137.) - noise((p - vec2(eps, 0)) * 137.),
    noise((p + vec2(0, eps)) * 137.) - noise((p - vec2(0, eps)) * 137.)
  );
  vec2 gradient = vec2(dx, dz) / (2. * eps) + grainNormal * mix(.115, .048, compact);
  vec3 normal = normalize(vec3(-gradient.x, -gradient.y, 1.));
  vec3 light = sunDirection;
  float facing = max(dot(normal, light), 0.);
  vec2 lightPath = normalize(light.xy);
  float shadow = 0.;
  for (int i = 0; i < 7; i++) {
    float k = float(i);
    float t = .006 + .0065 * k + .0025 * k * k;
    float blocker = height(p + lightPath * t) - h - t * light.z / length(light.xy);
    shadow = max(shadow, smoothstep(-.004 - t * .06, .008 + t * .035, blocker));
  }

  const vec3 ray = vec3(0., -${SLOPE}, ${FORESHORTENING});
  vec3 origin = vec3(plane, 0.);
  vec3 surface = vec3(p, h);
  int nearest = -1;
  float nearestDepth = h / ${FORESHORTENING};
  for (int i = 0; i < 20; i++) {
    if (i >= ballCount) break;
    vec4 ball = balls[i];
    vec3 toBall = ball.xyz - origin;
    float z = dot(toBall, ray);
    float radius = ball.w;
    float roughness = ballStyles[i].x;
    float r = radius * (1. + roughness * (noise(screen * 26. + ballStyles[i].y) - .52));
    float d2 = dot(toBall, toBall) - z * z;
    float edge = r * r - d2;
    if (edge > 0.) {
      float at = z + sqrt(edge);
      if (at > nearestDepth) {
        nearestDepth = at;
        nearest = i;
      }
    }
    vec3 toShade = ball.xyz - surface;
    float along = dot(toShade, light);
    if (along > .0) {
      float separation = length(toShade - light * along);
      float falloff = 1. + max(.0, along / radius - .7) * .7;
      float penumbra = .13 * radius + along * .08;
      float occlusion = 1. - smoothstep(radius - penumbra, radius + penumbra, separation);
      shadow = max(shadow, occlusion / falloff);
    }
    float contact = length(p - ball.xy) / radius;
    shadow = max(shadow, .81 * (1. - smoothstep(.23, 1.16, contact)));
  }
  vec3 snow = powder(p, facing, shadow, compact, smoothstep(.011, .057, -dent));
  if (nearest >= 0) {
    vec4 ball = balls[nearest];
    vec3 sphere = origin + ray * nearestDepth;
    vec3 n = normalize(sphere - ball.xyz);
    float roll = ballStyles[nearest].y;
    float crystalX = sphere.x + roll;
    vec2 skin = vec2(crystalX + sphere.z * .71, sphere.y - sphere.z * .60);
    float rough = ballStyles[nearest].x;
    vec3 roughNormal = normalize(n + (vec3(noise(skin * 46.), noise(skin.yx * 57.), noise(skin * 78.)) - .5)
                               * (.25 + rough * 1.16));
    float snowCap = smoothstep(.45, 1., n.z) * snowfall;
    snow = powder(skin, max(0., dot(roughNormal, light)), .28 * (1. - smoothstep(-.73, .35, n.z)),
                  .18 - snowCap * .15, .0);
    float packing = noise(skin * 89.) + noise(skin.yx * 168.) * .54 - .77;
    float sphereDiffuse = smoothstep(.05, .94, dot(n, light));
    float lower = 1. - smoothstep(-.78, .14, n.z);
    snow *= .74 + sphereDiffuse * .24 - lower * .14;
    snow += packing * (.106 + rough * .11) + snowCap * .06;
  }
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
  balls = [];
  illumination = null;
  snowfall = 0;
  changed = null;
  frame = 0;

  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, preserveDrawingBuffer: true, depth: false, stencil: false, powerPreference: 'high-performance'
    });
    if (!gl) throw new Error('WebGL 2 is unavailable');
    this.gl = gl;
    const program = makeProgram(gl);
    gl.useProgram(program);
    gl.bindVertexArray(gl.createVertexArray());
    this.resolution = gl.getUniformLocation(program, 'resolution');
    this.view = gl.getUniformLocation(program, 'view');
    this.ballPositions = gl.getUniformLocation(program, 'balls[0]');
    this.ballStyles = gl.getUniformLocation(program, 'ballStyles[0]');
    this.ballCount = gl.getUniformLocation(program, 'ballCount');
    this.sky = gl.getUniformLocation(program, 'skyLight');
    this.sun = gl.getUniformLocation(program, 'sunLight');
    this.sunDirection = gl.getUniformLocation(program, 'sunDirection');
    this.accumulation = gl.getUniformLocation(program, 'snowfall');
    this.positions = new Float32Array(MAX_BALLS * 4);
    this.styles = new Float32Array(MAX_BALLS * 2);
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
    const balls = this.balls.slice(0, MAX_BALLS);
    for (let i = 0; i < balls.length; i++) {
      const { x, y, r, rough, roll } = balls[i];
      this.positions.set([x, y, this.heightAt(x, y) + r * .88, r], i * 4);
      this.styles.set([rough, roll], i * 2);
    }
    gl.uniform1i(this.ballCount, balls.length);
    if (balls.length) {
      gl.uniform4fv(this.ballPositions, this.positions);
      gl.uniform2fv(this.ballStyles, this.styles);
    }
    const light = this.illumination ?? LIGHTS.sun;
    gl.uniform3fv(this.sky, light.sky);
    gl.uniform3fv(this.sun, light.sun);
    gl.uniform3fv(this.sunDirection, light.direction);
    gl.uniform1f(this.accumulation, this.snowfall);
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
    for (let i = 0; i < 4; i++) {
      worldY = flatY - SLOPE / FORESHORTENING * this.heightAt(worldX, worldY);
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

  heightAt(x, y) {
    return drifts(x, y) + this.readHeight(x, y) * (1 - this.snowfall * .38);
  }

  sweepFootprint(radius) {
    const { width, height } = this.dimensions();
    const diameter = radius * 2 * .97;
    return {
      width: diameter / 1.37 * this.canvas.clientWidth / width,
      height: diameter * FORESHORTENING * this.canvas.clientHeight / height
    };
  }

  project(x, y, elevation = 0) {
    const { width, height } = this.dimensions();
    return {
      x: x / width + .5,
      y: .5 - (y * FORESHORTENING + (this.heightAt(x, y) + elevation) * SLOPE) / height
    };
  }

  hitBall(x, y) {
    const screen = this.project(x, y);
    const { width, height } = this.dimensions();
    return this.balls.slice().reverse().find(ball => {
      const center = this.project(ball.x, ball.y, ball.r * .88);
      return Math.hypot((screen.x - center.x) * width, (screen.y - center.y) * height) <= ball.r * 1.18;
    });
  }

  imprint({ x, y, r, fromX = x, fromY = y, fromR = r, type, depth = 1, mask, tangentX = 1, tangentY = 0 }) {
    const cx = (x / WORLD + .5) * SIZE - .5;
    const cy = (y / WORLD + .5) * SIZE - .5;
    const sx = (fromX / WORLD + .5) * SIZE - .5;
    const sy = (fromY / WORLD + .5) * SIZE - .5;
    const dx = cx - sx, dy = cy - sy;
    const lengthSquared = dx * dx + dy * dy;
    const extent = Math.max(r, fromR) / INV_GRID * (mask ? 1.65 : 1.55);
    const left = Math.max(0, Math.floor(Math.min(cx, sx) - extent));
    const right = Math.min(SIZE - 1, Math.ceil(Math.max(cx, sx) + extent));
    const bottom = Math.max(0, Math.floor(Math.min(cy, sy) - extent));
    const top = Math.min(SIZE - 1, Math.ceil(Math.max(cy, sy) + extent));
    if (left > right || bottom > top) return;

    for (let row = bottom; row <= top; row++) {
      for (let column = left; column <= right; column++) {
        const index = row * SIZE + column;
        const t = lengthSquared ? Math.max(0, Math.min(1, ((column - sx) * dx + (row - sy) * dy) / lengthSquared)) : 1;
        const radius = mix(fromR, r, t) / INV_GRID;
        const u = (column - sx - dx * t) / radius, v = (row - sy - dy * t) / radius;
        if (Math.abs(u) > 1.55 || Math.abs(v) > 1.55) continue;
        const grain = hash(column * 17.313, row * 11.239);
        const clump = noise(column * .31, row * .29);
        const d = (mask ? mask(u, v) : Math.hypot(u, v)) + (clump - .50) * .15 + (grain - .50) * .065;
        const current = this.pixels[index];
        let next = current;
        if (type === 'sweep') {
          const across = u * tangentY - v * tangentX;
          const along = u * tangentX + v * tangentY;
          const oval = Math.hypot(across, along * 1.37);
          const strength = 1 - smoothstep(.24, .97, oval);
          if (strength > 0) {
            const furrow = .5 + .5 * Math.sin((column * tangentY - row * tangentX) * .38 + clump * .27);
            const level = EMPTY - 2 - Math.round(furrow * 2 + clump);
            next = Math.round(mix(current, level, strength * depth * .93));
          } else if (oval < 1.51 && current >= EMPTY) {
            const edge = smoothstep(.91, 1.20, oval) * (1 - smoothstep(1.20, 1.51, oval));
            const broad = noise(column * .067, row * .054);
            const deposit = Math.abs(across) > .62 ? 2 + broad * 8 + clump * 2 : broad * 2;
            next = Math.max(current, EMPTY + Math.round(deposit * edge * depth));
          }
        } else if (d < 1) {
          const roof = Math.max(0, 1 - d * d);
          const depression = mask ? smoothstep(0, .68, roof) : Math.pow(roof, .79);
          next = Math.min(current, EMPTY - Math.round(depression * depth * (36 + 4 * grain + 7 * clump)));
        } else if (d < 1.46 && current >= EMPTY && depth > .32) {
          const ruffle = clump * .093;
          const rim = smoothstep(.94, 1.11 + ruffle, d) * (1 - smoothstep(1.14 + ruffle, 1.47, d));
          next = Math.max(current, EMPTY + Math.round(rim * depth * (5 + clump * 20 + grain * 7)));
        }
        this.pixels[index] = next;
      }
    }
    this.invalidate(left, right, bottom, top);
  }

  replaceTerrain(pixels) {
    this.pixels = pixels;
    this.invalidate(0, SIZE - 1, 0, SIZE - 1);
  }

  clear() {
    this.pixels.fill(EMPTY);
    this.replaceTerrain(this.pixels);
  }

  invalidate(left, right, bottom, top) {
    const previous = this.changed;
    this.changed = previous ? {
      left: Math.min(left, previous.left), right: Math.max(right, previous.right),
      bottom: Math.min(bottom, previous.bottom), top: Math.max(top, previous.top)
    } : { left, right, bottom, top };
    this.redraw();
  }

  restore() {
    const state = new SnowField(this.canvas);
    state.pixels = this.pixels;
    state.balls = this.balls;
    state.illumination = this.illumination;
    state.snowfall = this.snowfall;
    state.invalidate(0, SIZE - 1, 0, SIZE - 1);
    return state;
  }
}

const normalized = (x, y, z) => {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
};

export const LIGHTS = {
  sun: { sky: [.51, .655, .824], sun: [.992, .982, .949], direction: normalized(-.66, .59, .57) },
  cloud: { sky: [.49, .572, .67], sun: [.799, .838, .883], direction: normalized(-.38, .49, .77) },
  dusk: { sky: [.545, .493, .662], sun: [1.0, .863, .72], direction: normalized(-.84, .42, .36) },
  moon: { sky: [.215, .282, .438], sun: [.618, .728, .902], direction: normalized(.62, .52, .53) }
};

const smoothstep = (from, to, x) => {
  const a = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return a * a * (3 - 2 * a);
};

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
  const a = x + .38 * y, b = .31 * x - 1.14 * y;
  const warp = noise(a * .91 + 2.4, b * .91 + 4.9) * .44;
  const banks = noise(a * .84 + 23.3 + warp, b * 1.28 + 18.1 + warp);
  const pillows = noise(a * 1.7 + 9.7, b * 2.97 + 3.1);
  const pack = noise(x * 8.2 + 14.1, y * 8.2 + 4.3);
  return (banks * banks - .29) * .245 + (pillows - .5) * .035 + (pack - .5) * .004;
}
