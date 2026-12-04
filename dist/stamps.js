const radians = (degrees) => degrees * Math.PI / 180;

function oval(x, y, cx, cy, rx, ry, angle = 0) {
  const dx = x - cx, dy = y - cy;
  const sin = Math.sin(angle), cos = Math.cos(angle);
  return Math.hypot((dx * cos + dy * sin) / rx, (dy * cos - dx * sin) / ry);
}

function segment(x, y, ax, ay, bx, by, width) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy) / width;
}

function shape(points, bevel) {
  return (x, y) => {
    let inside = false;
    let edge = Infinity;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [ax, ay] = points[j], [bx, by] = points[i];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
      edge = Math.min(edge, segment(x, y, ax, ay, bx, by, bevel));
    }
    return Math.max(0, 1 + edge * (inside ? -1 : 1));
  };
}

const heart = shape(Array.from({ length: 40 }, (_, i) => {
  const angle = i * 2 * Math.PI / 40;
  return [
    .056 * 16 * Math.sin(angle) ** 3,
    .060 * (13 * Math.cos(angle) - 5 * Math.cos(2 * angle) - 2 * Math.cos(3 * angle) - Math.cos(4 * angle)) + .11
  ];
}), .22);

const star = shape(Array.from({ length: 10 }, (_, i) => {
  const angle = radians(90 + i * 36);
  const radius = i % 2 ? .43 : .96;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
}), .22);

const spruce = shape([
  [0, .91], [.41, .43], [.19, .43], [.62, .03], [.35, .03], [.86, -.38],
  [.14, -.42], [.14, -.76], [-.14, -.76], [-.14, -.42], [-.86, -.38],
  [-.35, .03], [-.62, .03], [-.19, .43], [-.41, .43]
], .16);

const branches = [];
for (let i = 0; i < 6; i++) {
  const a = radians(i * 60 + 30);
  const cos = Math.cos(a), sin = Math.sin(a);
  const x = cos * .53, y = sin * .53;
  branches.push([0, 0, cos * .88, sin * .88, .076]);
  branches.push([x, y, x + Math.cos(a + .8) * .25, y + Math.sin(a + .8) * .25, .064]);
  branches.push([x, y, x + Math.cos(a - .8) * .25, y + Math.sin(a - .8) * .25, .064]);
}

function catPaw(x, y) {
  const toes = [
    [-.52, .13, .139, .168, .30], [-.20, .42, .143, .176, .16],
    [.20, .42, .143, .176, -.16], [.52, .13, .139, .168, -.30]
  ];
  const pads = toes.map(toe => oval(x, y, ...toe));
  const claws = toes.map(([a, b, , , angle]) => {
    const x1 = a - Math.sin(angle) * .088;
    return segment(x, y, x1, b + .271, x1 - Math.sin(angle) * .063, b + .382, .047);
  });
  return Math.min(oval(x, y, 0, -.22, .41, .31),
    oval(x, y, -.235, -.392, .192, .152), oval(x, y, .235, -.392, .192, .152),
    ...pads, ...claws);
}

function dogPaw(x, y) {
  const heel = Math.min(oval(x, y, 0, -.139, .27, .30),
    oval(x, y, -.24, -.36, .287, .258, -.50), oval(x, y, .24, -.36, .287, .258, .50));
  return Math.min(heel, oval(x, y, -.61, .13, .165, .253, .52),
    oval(x, y, -.238, .54, .161, .30, .11), oval(x, y, .238, .54, .161, .30, -.11),
    oval(x, y, .61, .13, .165, .253, -.52));
}

export const STAMP_RADIUS = .132;

const ring = (x, y, cx, cy, rx, ry, width) => Math.abs(oval(x, y, cx, cy, rx, ry) - 1) / width;
const smile = (x, y) => y < -.08 ? ring(x, y, 0, -.08, .45, .31, .24) : Infinity;

export const STAMPS = {
  heart: { label: '爱心', shape: heart, icon: 'M12 20 4.6 12.8C-.1 8.3 6.6 2.7 12 8c5.4-5.3 12.1.3 7.4 4.8Z' },
  star: { label: '星星', shape: star, icon: 'm12 2.7 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17l-5.6 2.9 1.1-6.2L3 9.3l6.2-.9Z' },
  flake: { label: '雪花', shape: (x, y) => Math.min(...branches.map(branch => segment(x, y, ...branch))),
    icon: 'M12 2v20M3.4 7l17.2 10M3.4 17 20.6 7M9 4l3 3 3-3M9 20l3-3 3 3M4 10l3.5-.8L7 5M17 19l-.5-4.2L20 14M4 14l3.5.8L7 19M17 5l-.5 4.2 3.5.8' },
  spruce: { label: '小雪松', shape: spruce, depth: .82,
    icon: 'M12 2.6 8 8h2l-5 5h3.1L3.7 18.1l6.6.1v3.2h3.4v-3.2l6.6-.1-4.4-5.1H19l-5-5h2Z' },
  cat: { label: '小猫爪印', shape: catPaw,
    icon: 'M3.8 6l.2-1m4.5-2 .2-1m6.6 1-.2-1m4.7 4-.2-1M7 17c0-2.5 2.5-4.7 5-4.7s5 2.2 5 4.7c0 3-3.5 1.5-5 1.5S7 20 7 17ZM4.6 12c-1.1 0-1.8-.9-1.8-2s.7-1.7 1.6-1.7 2.1.8 2.1 2S5.8 12 4.6 12Zm4.5-2.8c-1 0-1.7-1.1-1.7-2.2s.6-2.1 1.6-2.1 1.8 1 1.8 2.1-.7 2.2-1.7 2.2Zm5.8 0c1 0 1.7-1.1 1.7-2.2S16 5 15 5s-1.8 1-1.8 2.1.7 2.1 1.7 2.1Zm4.5 2.8c1.1 0 1.8-.9 1.8-2s-.7-1.7-1.6-1.7-2.1.8-2.1 2 .7 1.7 1.9 1.7Z' },
  dog: { label: '小狗爪印', shape: dogPaw,
    icon: 'M6 17c0-2 3.4-5 6-5s6 3 6 5c0 1.8-1 3-2.5 3-1.8 0-2.3-.9-3.5-.9s-1.7.9-3.5.9C7 20 6 18.8 6 17ZM4 12c-2 0-2.8-4.3-.9-4.4 1.7-.1 3 4.4.9 4.4Zm4.8-2.6C6.2 9.4 6 4 8 4s3.2 5.4.8 5.4Zm6.4 0C17.8 9.4 18 4 16 4s-3.2 5.4-.8 5.4ZM20 12c2 0 2.8-4.3.9-4.4-1.7-.1-3 4.4-.9 4.4Z' },
  bear: { label: '小熊', shape: (x, y) => Math.min(ring(x, y, 0, -.11, .67, .57, .12),
      ring(x, y, -.57, .54, .25, .25, .25), ring(x, y, .57, .54, .25, .25, .25),
      oval(x, y, -.25, .01, .085, .09), oval(x, y, .25, .01, .085, .09),
      oval(x, y, 0, -.25, .13, .08)), icon: 'M6.4 8.1a3 3 0 1 1 3-3m5.2 0a3 3 0 1 1 3 3M12 5c4.5 0 8 3.6 8 8s-3.5 7.5-8 7.5S4 17.4 4 13s3.5-8 8-8Zm-3 7h.01m5.99 0h.01M11 15h2' },
  smile: { label: '笑脸', shape: (x, y) => Math.min(smile(x, y),
      oval(x, y, -.28, .27, .105, .125), oval(x, y, .28, .27, .105, .125)),
    icon: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm-3 7h.01m5.99 0h.01M8 13.7a4.5 4.5 0 0 0 8 0' }
};

// Kept available for replaying works saved when this picker included rabbit prints.
export const LEGACY_STAMPS = {
  rabbit: { shape: (x, y) => Math.min(oval(x, y, -.43, .36, .26, .49, -.24),
    oval(x, y, .43, .36, .26, .49, .24),
    oval(x, y, -.22, -.61, .18, .26, .15), oval(x, y, .22, -.61, .18, .26, -.15)) }
};
