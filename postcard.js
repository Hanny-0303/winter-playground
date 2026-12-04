export const CARDS = {
  linen: { title: '初雪来信', paper: '#eee6d7', light: '#fffaf0', dark: '#c7b7a3',
    line: '#e8dccb', ink: '#3e342c', emblem: '#d0bfaa', grain: '#967b62' },
  midnight: { title: '冬夜礼物', paper: '#101b30', light: '#24334d', dark: '#091222',
    line: '#d5a852', ink: '#f0c776', emblem: '#e1b96a', grain: '#9aafcd' }
};

const FRAME = { x: .042, y: .034, width: .916, height: .765 };
const SERIF = '"Songti SC", "Noto Serif CJK SC", "SimSun", serif';
const textures = new Map();
const clamp = (x) => Math.max(0, Math.min(1, x));

function grain(context, key, style) {
  if (textures.has(key)) return context.createPattern(textures.get(key), 'repeat');
  const tile = document.createElement('canvas');
  tile.width = tile.height = 176;
  const ctx = tile.getContext('2d');
  let seed = 12723;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 4900; i++) {
    ctx.fillStyle = rand() < .47 ? style.grain : '#fffaf3';
    ctx.globalAlpha = rand() * (key === 'linen' ? .18 : .11);
    ctx.fillRect(rand() * 176, rand() * 176, rand() * 3.1 + .4, rand() * 1.35 + .22);
  }
  textures.set(key, tile);
  return context.createPattern(tile, 'repeat');
}

function snowflake(ctx, x, y, radius) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = i * Math.PI / 3;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const tipX = x + dx * radius, tipY = y + dy * radius;
    ctx.moveTo(x, y);
    ctx.lineTo(tipX, tipY);
    for (const t of [.49, .74]) {
      const startX = x + dx * radius * t, startY = y + dy * radius * t;
      for (const wing of [-1, 1]) {
        ctx.moveTo(startX, startY);
        ctx.lineTo(startX + Math.cos(angle + wing * .78) * radius * .26,
          startY + Math.sin(angle + wing * .78) * radius * .26);
      }
    }
  }
  ctx.stroke();
}

function centeredText(ctx, text, x, y, tracking) {
  const chars = [...text];
  const widths = chars.map(char => ctx.measureText(char).width);
  const width = widths.reduce((sum, value) => sum + value, 0) + tracking * (chars.length - 1);
  let left = x - width * .5;
  chars.forEach((char, index) => {
    ctx.fillText(char, left, y);
    left += widths[index] + tracking;
  });
}

export function cropBounds(snow) {
  const factor = FRAME.width * .8 / FRAME.height;
  return { w: Math.min(snow.width, snow.height * factor), h: Math.min(snow.height, snow.width / factor) };
}

export function renderPostcard(target, snow, key, date, crop, width = 1200) {
  const style = CARDS[key];
  const height = Math.round(width / .8);
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;
  const ctx = target.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, style.light);
  gradient.addColorStop(.5, style.paper);
  gradient.addColorStop(1, style.dark);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = grain(ctx, key, style);
  ctx.fillRect(0, 0, width, height);
  const x = width * FRAME.x, y = height * FRAME.y;
  const w = width * FRAME.width, h = height * FRAME.height;
  const { w: sw, h: sh } = cropBounds(snow);
  if (snow.width > 0 && snow.height > 0) {
    ctx.drawImage(snow, (snow.width - sw) * clamp(crop.x), (snow.height - sh) * clamp(crop.y), sw, sh, x, y, w, h);
  }
  ctx.lineWidth = Math.max(1, width * .0026);
  ctx.strokeStyle = style.line;
  ctx.strokeRect(x - ctx.lineWidth, y - ctx.lineWidth, w + 2 * ctx.lineWidth, h + 2 * ctx.lineWidth);
  if (key === 'linen') {
    ctx.lineWidth = Math.max(.75, width * .0011);
    ctx.strokeStyle = '#fffdf7';
    ctx.strokeRect(x - width * .006, y - width * .006, w + width * .012, h + width * .012);
  }

  ctx.fillStyle = style.ink;
  ctx.font = Math.round(width * .055) + 'px ' + SERIF;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  centeredText(ctx, style.title, width * .50, height * (date ? .874 : .895), width * .009);
  if (date) {
    ctx.font = Math.round(width * .027) + 'px Georgia, serif';
    centeredText(ctx, date, width * .50, height * .937, width * .007);
  }
  const emblemX = width * .900, emblemY = height * .930, radius = width * .028;
  ctx.lineWidth = Math.max(.8, width * .0020);
  ctx.lineCap = ctx.lineJoin = 'round';
  if (key === 'linen') {
    ctx.strokeStyle = '#fffaf0';
    snowflake(ctx, emblemX + width * .0019, emblemY + width * .0017, radius);
  }
  ctx.strokeStyle = style.emblem;
  snowflake(ctx, emblemX, emblemY, radius);
}
