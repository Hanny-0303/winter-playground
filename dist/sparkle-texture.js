const SIZE = 40;
const CENTER = SIZE / 2;
const HALO = 96;

// Sprite colours per tint (0 gold, 1 rose, 2 lilac, 3 ice) and sprite style.
// Each entry: glow centre, glow middle, core fill, core outline.
const PALETTES = [
  [['#ffda92', '#d9933b88', '#efae52', '#b27137b8'], ['#fff8df', '#ebb25270', '#fff7d9', '#d1903bb0'],
    ['#fff8df', '#ebb25270', '#fff8de', '#cb8e3d9c']],
  [['#ff9fbd', '#e0457a99', '#f0507f', '#9c2552c0'], ['#ffe3ec', '#f0608f80', '#ffc4d8', '#c03a6ac0'],
    ['#fff0f5', '#f0608f80', '#fff0f5', '#b8305f']],
  [['#c9b8ff', '#7a5ee099', '#8c6cf0', '#4a31a8c0'], ['#ece6ff', '#8a6cf080', '#d4c8ff', '#6046c0c0'],
    ['#f4f0ff', '#8a6cf080', '#f3efff', '#5a40b8']],
  [['#a8e2ff', '#2f9fe099', '#3aa8e8', '#1a5f94c0'], ['#e0f5ff', '#4ab4f080', '#bfe8ff', '#2a80b8c0'],
    ['#f0fbff', '#4ab4f080', '#eefaff', '#2a78b0']]
];

// Colours as "r,g,b" for the particles drawn directly on the canvas. Tint 0 uses the gold styles in world.js.
export const TINT_COLORS = [
  null,
  { color: '232,70,125', core: '255,226,236', rim: '156,37,82' },
  { color: '124,92,232', core: '238,232,255', rim: '74,49,168' },
  { color: '52,160,226', core: '226,247,255', rim: '26,95,148' }
];

function flare(ctx, horizontal, color) {
  const line = horizontal ? ctx.createLinearGradient(0, 0, SIZE, 0) : ctx.createLinearGradient(0, 0, 0, SIZE);
  line.addColorStop(0, color + '00');
  line.addColorStop(.5, color);
  line.addColorStop(1, color + '00');
  ctx.strokeStyle = line;
  ctx.lineWidth = .8;
  ctx.beginPath();
  ctx.moveTo(horizontal ? 0 : CENTER, horizontal ? CENTER : 0);
  ctx.lineTo(horizontal ? SIZE : CENTER, horizontal ? CENTER : SIZE);
  ctx.stroke();
}

function sprite(style, [centre, middle, fill, outline]) {
  const texture = document.createElement('canvas');
  texture.width = texture.height = SIZE;
  const ctx = texture.getContext('2d');
  const glow = ctx.createRadialGradient(CENTER, CENTER, 0, CENTER, CENTER, CENTER);
  glow.addColorStop(0, centre);
  glow.addColorStop(.31, middle);
  glow.addColorStop(1, middle.slice(0, 7) + '00');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, SIZE, SIZE);

  if (style === 2) {
    flare(ctx, true, fill);
    flare(ctx, false, fill);
    ctx.beginPath();
    ctx.moveTo(CENTER, 2);
    ctx.quadraticCurveTo(23, 17, 36, CENTER);
    ctx.quadraticCurveTo(23, 23, CENTER, 38);
    ctx.quadraticCurveTo(17, 23, 4, CENTER);
    ctx.quadraticCurveTo(17, 17, CENTER, 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = outline;
    ctx.lineWidth = .9;
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(CENTER, CENTER, style === 0 ? 5.9 : 7.2, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.7;
    ctx.stroke();
  }
  return texture;
}

function halo() {
  const texture = document.createElement('canvas');
  texture.width = texture.height = HALO;
  const ctx = texture.getContext('2d');
  const glow = ctx.createRadialGradient(HALO / 2, HALO / 2, 0, HALO / 2, HALO / 2, HALO / 2);
  glow.addColorStop(0, 'rgba(255,240,200,.62)');
  glow.addColorStop(.3, 'rgba(255,208,120,.26)');
  glow.addColorStop(1, 'rgba(255,190,100,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, HALO, HALO);
  return texture;
}

// stars[tint * 3 + style] is the sprite for one particle; halo is the soft light around the wand tip.
export function makeSparkleTextures() {
  return { stars: PALETTES.flatMap(styles => styles.map((colors, style) => sprite(style, colors))), halo: halo() };
}
